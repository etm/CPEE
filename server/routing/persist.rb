#!/usr/bin/ruby
#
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

require 'json'
require 'redis'
require 'daemonite'
require_relative '../../lib/cpee/value_helper'
require_relative '../../lib/cpee/redis'
require_relative '../../lib/cpee/message'

EVENTS =

Daemonite.new do |opts|
  opts[:runtime_opts] += [
    ["--url=URL", "-uURL", "Specify redis url", ->(p){ opts[:redis_url] = p }],
    ["--db=DB", "-dDB", "Specify redis db, e.g. 1", ->(p) { opts[:redis_db] = p.to_i }],
    ["--workers=NUM", "-wNUM", "Number of workers that are expected, e.g. 3", ->(p) { opts[:workers] = p.to_i }]
  ]

  on startup do
    opts[:redis_db] ||= 1 if opts[:redis_db].nil?
    opts[:events] = []
    0.upto(opts[:workers]-1) do |w|
      opts[:events] += [
        'event:' + ('%02i' % w) + ':transaction/start',
        'event:' + ('%02i' % w) + ':state/change',
        'event:' + ('%02i' % w) + ':executionhandler/change',
        'event:' + ('%02i' % w) + ':description/change',
        'event:' + ('%02i' % w) + ':description/sync',
        'event:' + ('%02i' % w) + ':dataelements/change',
        'event:' + ('%02i' % w) + ':documents/change',
        'event:' + ('%02i' % w) + ':endpoints/change',
        'event:' + ('%02i' % w) + ':attributes/change',
        'event:' + ('%02i' % w) + ':transformation/change',
        'event:' + ('%02i' % w) + ':status/change',
        'event:' + ('%02i' % w) + ':position/change',
        'event:' + ('%02i' % w) + ':handler/change',
        'callback:' + ('%02i' % w) + ':activity/content',
        'callback:' + ('%02i' % w) + ':vote/content'
      ]
    end
    opts[:events].freeze
    CPEE::redis_connect opts, 'Server Routing Persist'
    opts[:pubsubredis] = opts[:redis_dyn].call 'Server Routing Persist Sub'
  rescue => e
    puts e.message
    puts e.backtrace
  end

  run do
    opts[:pubsubredis].subscribe(opts[:events]) do |on|
      on.message do |what, message|
        mess = JSON.parse(message[message.index(' ')+1..-1])
        instance = mess.dig('instance')
        case what
          when /callback:\d+:activity\/content/
            key = mess.dig('content','key')
            opts[:redis].multi do |multi|
              multi.sadd("instance:#{instance}/callbacks",key)
              multi.set("instance:#{instance}/callbacks/#{key}/uuid",mess.dig('content','activity-uuid'),keepttl: true)
              multi.set("instance:#{instance}/callbacks/#{key}/label",mess.dig('content','label'),keepttl: true)
              multi.set("instance:#{instance}/callbacks/#{key}/position",mess.dig('content','activity'),keepttl: true)
              multi.set("instance:#{instance}/callbacks/#{key}/type",'callback',keepttl: true)
              multi.set("instance:#{instance}/callbacks/#{key}/alive",'true',keepttl: true) if mess.dig('content','alive')
            end
          when /callback:\d+:vote\/content/
            key = mess.dig('content','key')
            opts[:redis].multi do |multi|
              multi.sadd("instance:#{instance}/callbacks",key)
              multi.set("instance:#{instance}/callbacks/#{key}/subscription",mess.dig('content','subscription'),keepttl: true)
              multi.set("instance:#{instance}/callbacks/#{key}/uuid",mess.dig('content','activity-uuid'),keepttl: true)
              multi.set("instance:#{instance}/callbacks/#{key}/label",mess.dig('content','label'),keepttl: true)
              multi.set("instance:#{instance}/callbacks/#{key}/position",mess.dig('content','activity'),keepttl: true)
              multi.set("instance:#{instance}/callbacks/#{key}/type",'vote',keepttl: true)
            end
          when /event:\d+:state\/change/
            opts[:redis].multi do |multi|
              unless mess.dig('content','state') == 'purged'
                multi.set("instance:#{instance}/state",mess.dig('content','state'),keepttl: true)
                multi.set("instance:#{instance}/state/@changed",mess.dig('timestamp'),keepttl: true)
              end
            end
          when /event:\d+:executionhandler\/change/
            opts[:redis].set("instance:#{instance}/executionhandler",mess.dig('content','executionhandler'),keepttl: true)
          when /event:\d+:description\/change/
            opts[:redis].multi do |multi|
              multi.set("instance:#{instance}/description",mess.dig('content','description'),keepttl: true)
              multi.set("instance:#{instance}/dslx",mess.dig('content','dslx'),keepttl: true)
              multi.set("instance:#{instance}/dsl",mess.dig('content','dsl'),keepttl: true)
              multi.set("instance:#{instance}/dslx/@change_uuid",mess.dig('content','change_uuid'),keepttl: true)
              unless mess.dig('content','change_pending') # otherwise description/sync brings it
                multi.set("instance:#{instance}/description/@change_uuid",mess.dig('content','change_uuid'),keepttl: true)
              end
            end
          when /event:\d+:description\/sync/
            # asynchronous result, only valid when the dslx did not change in the meantime
            opts[:redis].watch("instance:#{instance}/dslx/@change_uuid") do |rd|
              if rd.get("instance:#{instance}/dslx/@change_uuid") == mess.dig('content','change_uuid')
                rd.multi do |multi|
                  multi.set("instance:#{instance}/description",mess.dig('content','description'),keepttl: true)
                  multi.set("instance:#{instance}/description/@change_uuid",mess.dig('content','change_uuid'),keepttl: true)
                end
              else
                rd.unwatch
              end
            end
          when /event:\d+:dataelements\/change/, /event:\d+:documents\/change/, /event:\d+:endpoints\/change/, /event:\d+:attributes\/change/
            topic = mess.dig('topic')
            max = opts[:redis].zrange("instance:#{instance}/#{topic}", -1, -1, :withscores => true)&.dig(0,1).to_i
            if (eles = mess.dig('content','sort'))&.any?
              opts[:redis].multi do |multi|
                eles.each_with_index do |e,i|
                  multi.zadd("instance:#{instance}/#{topic}",i,e,xx: true)
                end
              end
            end
            opts[:redis].multi do |multi|
              mess.dig('content','changed')&.each_with_index do |c,i|
                unless what =~ /event:\d+:attributes\/change/ && c == 'uuid'
                  multi.zadd("instance:#{instance}/#{topic}",max + 1 + i,c,nx: true)
                  multi.set("instance:#{instance}/#{topic}/#{c}",CPEE::ValueHelper::generate(mess.dig('content','values',c)),keepttl: true)
                end
              end
              mess.dig('content','deleted')&.to_a&.each do |c|
                unless what =~ /event:\d+:attributes\/change/ && c == 'uuid'
                  multi.zrem("instance:#{instance}/#{topic}",c)
                  multi.del("instance:#{instance}/#{topic}/#{c}")
                end
              end
            end
          when /event:(\d+):transaction\/start/
            opts[:redis].publish('event:' + $1 + ':transaction/finished',message)
          when /event:\d+:transformation\/change/
            opts[:redis].multi do |multi|
              multi.set("instance:#{instance}/transformation/description",mess.dig('content','description'),keepttl: true)
              multi.set("instance:#{instance}/transformation/description/@type",mess.dig('content','description_type'),keepttl: true)
              multi.set("instance:#{instance}/transformation/dataelements",mess.dig('content','dataelements'),keepttl: true)
              multi.set("instance:#{instance}/transformation/dataelements/@type",mess.dig('content','dataelements_type'),keepttl: true)
              multi.set("instance:#{instance}/transformation/endpoints",mess.dig('content','endpoints'),keepttl: true)
              multi.set("instance:#{instance}/transformation/endpoints/@type",mess.dig('content','endpoints_type'),keepttl: true)
              multi.set("instance:#{instance}/transformation/dslx",mess.dig('content','dslx'),keepttl: true)
              multi.set("instance:#{instance}/transformation/dslx/@type",mess.dig('content','dslx_type'),keepttl: true)
              multi.set("instance:#{instance}/transformation/dslx/@extension",mess.dig('content','dslx_extension'),keepttl: true)
              if mess.dig('content','change_pending') # same dslx, but the description is no longer the one for it
                multi.del("instance:#{instance}/description/@change_uuid")
              end
            end
          when /event:\d+:status\/change/
            opts[:redis].multi do |multi|
              multi.set("instance:#{instance}/status/id",mess.dig('content','id'),keepttl: true)
              multi.set("instance:#{instance}/status/message",mess.dig('content','message'),keepttl: true)
            end
          when /event:\d+:position\/change/
            opts[:redis].multi do |multi|
              c = mess.dig('content')
              c.dig('unmark')&.each do |ele|
                multi.srem("instance:#{instance}/positions",ele['position'])
                multi.del("instance:#{instance}/positions/#{ele['position']}")
                multi.del("instance:#{instance}/positions/#{ele['position']}/@passthrough")
              end
              c.dig('before')&.each do |ele|
                multi.sadd("instance:#{instance}/positions",ele['position'])
                multi.set("instance:#{instance}/positions/#{ele['position']}",'before',keepttl: true)
              end
              c.dig('at')&.each do |ele|
                multi.sadd("instance:#{instance}/positions",ele['position'])
                multi.set("instance:#{instance}/positions/#{ele['position']}",'at',keepttl: true)
                multi.set("instance:#{instance}/positions/#{ele['position']}/@passthrough",ele['passthrough'],keepttl: true) if ele['passthrough']
              end
              c.dig('wait')&.each do |ele|
                multi.sadd("instance:#{instance}/positions",ele['position'])
                multi.set("instance:#{instance}/positions/#{ele['position']}",'at',keepttl: true)
                multi.set("instance:#{instance}/positions/#{ele['position']}/@passthrough",ele['passthrough'],keepttl: true) if ele['passthrough']
              end
              c.dig('after')&.each do |ele|
                multi.sadd("instance:#{instance}/positions",ele['position'])
                multi.set("instance:#{instance}/positions/#{ele['position']}",'after',keepttl: true)
              end
            end
          when /event:\d+:handler\/change/
            opts[:redis].multi do |multi|
              mess.dig('content','changed').each do |c|
                multi.sadd("instance:#{instance}/handlers",mess.dig('content','key'))
                multi.sadd("instance:#{instance}/handlers/#{mess.dig('content','key')}",c)
                multi.set("instance:#{instance}/handlers/#{mess.dig('content','key')}/url",mess.dig('content','url'),keepttl: true)
                multi.sadd("instance:#{instance}/handlers/#{c}",mess.dig('content','key'))
              end
              mess.dig('content','deleted').to_a.each do |c|
                multi.srem("instance:#{instance}/handlers/#{mess.dig('content','key')}",c)
                multi.srem("instance:#{instance}/handlers/#{c}",mess.dig('content','key'))
              end
            end
            if opts[:redis].scard("instance:#{instance}/handlers/#{mess.dig('content','key')}") < 1
              opts[:redis].multi do |multi|
                multi.del("instance:#{instance}/handlers/#{mess.dig('content','key')}/url")
                multi.del("instance:#{instance}/handlers/#{mess.dig('content','key')}/seq")
                multi.srem("instance:#{instance}/handlers",mess.dig('content','key'))
              end
              opts[:redis].smembers("instance:#{instance}/callbacks").each do |key|
                if opts[:redis].get("instance:#{instance}/callbacks/#{key}/subscription") == mess.dig('content','key')
                  CPEE::Message::send(:'vote-response',key,mess['cpee'],instance,{},{},true,opts[:redis],0)
                end
              end
            end
        end
      rescue => e
        puts e.message
        puts e.backtrace
      end
    end
  end
end.go!
