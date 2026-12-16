# This file is part of CPEE.
#
# CPEE is free software: you can redistribute it and/or modify it under the terms
# of the GNU Lesser General Public License as published by the Free Software Foundation,
# either version 3 of the License, or (at your option) any later version.
#
# CPEE is distributed in the hope that it will be useful, but WITHOUT ANY
# WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A
# PARTICULAR PURPOSE.  See the GNU Lesser General Public License for more details.
#
# You should have received a copy of the GNU Lesser General Public License along with
# CPEE (file LICENSE in the main directory).  If not, see
# <http://www.gnu.org/licenses/>.

require 'weel'
require 'json'
require 'redis'
require 'securerandom'
require 'riddl/client'
require 'cpee/value_helper'
require 'cpee/message'
require 'cpee/redis'
require 'get_process_mem'

require 'ostruct'
class ParaStruct < OpenStruct
  def to_json(*a)
    table.to_json
  end
end
def ⭐(a); ParaStruct.new(a); end

class Controller
  def initialize(id,dir,opts)
    CPEE::redis_connect(opts,"Instance #{id}")
    CPEE::Message::set_workers(opts[:workers])

    @redis = opts[:redis]
    @votes = []
    @votes_mutex = Mutex.new
    @stopping = false

    @id = id

    @attributes = opts[:attributes]
    @documents = opts[:documents]

    @thread = nil
    @opts = opts
    @instance = nil
    @loop_guard = {}

    @callback_keys = {}

    subscribed = WEEL::Continue.new
    @subs = Thread.new do
      @psredis = @opts[:redis_dyn].call "Instance #{@id} Callback Response"
      @psredis.psubscribe('callback-response:*','callback-end:*') do |on|
        on.psubscribe do |pattern, count|
          CPEE::alive_subscribe(@psredis,@id) if count == 2
        end
        on.subscribe do |channel, count|
          subscribed.continue
        end
        on.pmessage do |pat, what, message|
          if pat == 'callback-response:*'
            _, worker, identifier = what.split(':')
            if @callback_keys.has_key?(identifier)
              hw = @callback_keys[identifier]
              begin
                index = message.index(' ')
                mess = message[index+1..-1]
                instance, uuid = message[0...index].split(',')
                m = JSON.parse(mess)
                resp = []
                m['content']['values'].each do |e|
                  if e[1][0] == 'simple'
                    resp << Riddl::Parameter::Simple.new(e[0],e[1][1])
                  elsif e[1][0] == 'complex'
                    resp << Riddl::Parameter::Complex.new(e[0],e[1][1],e[1][2])
                  end
                end
                hw.send(:callback,resp,m['content']['headers'],dataelements)
              rescue => e
                hw.class::inform_connectionwrapper_error([self],e)
                stop unless hw.callback_retry(e)
              end
            end
          end
          if pat == 'callback-end:*'
            _, worker, identifier = what.split(':')
            @callback_keys.delete(identifier)
          end
        end
      end
      @psredis.close
    rescue =>  e
      sleep 1
      retry
    end
    subscribed.wait
    Thread.new do
      while true
        notify("status/resource_utilization", :mib => GetProcessMem.new.mb, **Process.times.to_h)
        sleep 3
      end
    end
  end

  attr_reader :id
  attr_reader :attributes
  attr_reader :documents
  attr_reader :loop_guard

  def uuid
    @attributes['uuid']
  end
  def host
    @opts[:host]
  end
  def base_url
    File.join(@opts[:url],'/')
  end
  def instance_url
    File.join(@opts[:url].to_s,@id.to_s,'/')
  end
  def instance_id
    @id
  end
  def base
    base_url
  end
  def instance=(inst)
    @instance = inst
  end
  def endpoints
    @instance.endpoints
  end
  def dataelements
    @instance.data
  end
  def url_result_transformation
    @opts[:url_result_transformation]
  end
  def url_code
   @opts[:url_code]
  end

  def start
    if vote("state/change", :state => 'running') && !@stopping
      @thread = @instance.start
      @thread.join
    else
      @thread = @instance.stop
      @thread.join
    end
  end

  def stop
    @stopping = true
    ### tell the instance to stop
    @instance.stop
    ### end all votes or it will not work
    Thread.new do # doing stuff in trap context is a nono. but in a thread its fine :-)
      @votes_mutex.synchronize { @votes.dup }.each do |key|
        # BEWARE111!!!1!! only send to worker 0, as voting goes through single worker
        # (cause i am not smart enough to make it work with multiple workers. Also voting
        # should not happen often, so the complexity is not worth it for now).
        CPEE::Message::send(:'vote-response',key,base,@id,uuid,info,true,@redis,0)
      end
    end
  end

  def info
    @attributes['info']
  end

  def notify(what,content={})
    content[:attributes] = attributes
    CPEE::Message::send(:event,what,base,@id,uuid,info,content,@redis)
  end

  def vote(what,content={})
    topic, name = what.split('/')
    handler = File.join(topic,'vote',name)
    pending = []

    @redis.smembers("instance:#{@id}/handlers/#{handler}").each do |client|
      pending << content.merge(:key => SecureRandom.hex(16), :attributes => attributes, :subscription => client)
    end
    votes = pending.map { |c| c[:key] }

    if votes.length > 0
      stopping = @votes_mutex.synchronize do
        @votes.concat(votes) unless @stopping
        @stopping
      end
      return true if stopping
      psredis = @opts[:redis_dyn].call "Instance #{@id} Vote"
      waiting = votes.dup
      collect = []
      changes = []
      psredis.subscribe(votes.map{|e| 'vote-response:00:' + e }) do |on|
        on.subscribe do |channel, count|
          if count == votes.length
            if @stopping
              psredis.unsubscribe
            else
              pending.each do |c|
                CPEE::Message::send(:callback,'vote/content',base,@id,uuid,info,c.slice(:key,:subscription,:'activity-uuid',:label,:activity),@redis)
              end
              CPEE::Message::wait(@redis,@opts[:redis_dyn].call("VOTE WAIT #{@id}"))
              pending.each do |c|
                CPEE::Message::send(:vote,what,base,@id,uuid,info,c,@redis)
              end
            end
          end
        end
        on.message do |what, message|
          index = message.index(' ')
          mess = message[index+1..-1]
          m = JSON.parse(mess)
          next unless waiting.delete(m['name'])
          cont, chg = vote_parse(m['content'])
          collect << cont
          changes << chg if chg && chg.any?
          @votes_mutex.synchronize { @votes.delete m['name'] }
          cancel_callback m['name']
          if waiting.empty?
            psredis.unsubscribe
          end
        end
      end
      ret = !collect.include?(false)
      changes.each { |chg| yield chg } if ret && block_given?
      ret
    else
      true
    end
  end

  # single value: true / 'true' continues; hash: { 'continue' => true, '/json/pointer' => value, ... }
  def vote_parse(content)
    val = content.is_a?(String) ? (JSON::parse(content) rescue content) : content
    if val.is_a?(Hash)
      [val['continue'] == true || val['continue'] == 'true', val.select { |k,_| k.to_s.start_with?('/') }]
    else
      [val == true || val == 'true', nil]
    end
  end

  def callback(hw,key,content)
    @callback_keys[key] = hw
    CPEE::Message::send(:callback,'activity/content',base,@id,uuid,info,content.merge(:key => key, :alive => true),@redis)
    CPEE::Message::wait(@redis,@opts[:redis_dyn].call("CB WAIT #{id}/#{key}"))
  end

  def callback_ready(endpoint,params)
    Thread.new do
      Riddl::Client.new(endpoint,nil,:connecttimeout => 5,:timeout => 10).head params
    rescue => e
      puts e.message
    end
  end

  def cancel_callback(key)
    CPEE::Message::send(:'callback-end',key,base,@id,uuid,info,{},@redis)
  end
end
