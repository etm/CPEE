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

require 'charlock_holmes'
require 'mimemagic'
require 'base64'
require 'securerandom'
require 'cpee-eval-ruby/translation'
require 'cpee/json_pointer'

class ConnectionWrapper < WEEL::ConnectionWrapperBase
  def self::loop_guard(arguments,id,count) # {{{
    controller = arguments[0]
    return false if controller.attributes['nednoamol']
    tsn = Time.now
    tso = controller.loop_guard[id][:timestamp] rescue Time.now
    controller.loop_guard[id] = { :count => count, :timestamp => tsn }
    # if we have more than 100 loop iterations and the last one took less than 2 seconds, we slow the hell down
    tso + 2 > tsn && count > 100
  end # }}}

  def self::inform_state_change(arguments,newstate) # {{{
    controller = arguments[0]
		controller.notify('state/change', :state => newstate)
    if newstate == :stopped || newstate == :finished
      controller.notify('dataelements/modify', :eid => 'ex-post', :values => controller.dataelements)
      controller.notify('endpoints/modify', :eid => 'ex-post', :values => controller.endpoints)
    end
  end # }}}
  def self::inform_syntax_error(arguments,err,code)# {{{
    # TODO extract spot (code) where error happened for better error handling (ruby 3.1 only)
    # https://github.com/rails/rails/pull/45818/commits/3beb2aff3be712e44c34a588fbf35b79c0246ca5
    controller = arguments[0]
    puts err.message
    puts err.backtrace
    begin
      controller.notify("description/error", :message => err.backtrace[0].match(/(.*?)(, Line |:)(\d+):\s(.*)/)[4] + err.message, :line => err.backtrace[0].match(/(.*?)(, Line |:)(\d+):/)[3], :where => err.backtrace[0].match(/(.*?)(, Line |:)(\d+):/)[1])
    rescue => e
      controller.notify("description/error", :message => err.message)
    end
  end# }}}
  def self::inform_connectionwrapper_error(arguments,err) # {{{
    controller = arguments[0]
    puts err.message
    puts err.backtrace
    begin
      if err.backtrace[0] !~ /, Line/
        controller.notify("executionhandler/error", :message => err.backtrace[0].gsub(/(Activity a\d+)/,'\1:'), :line => -1, :where => err.backtrace[0].match(/Activity a\d+/)[0])
      else
        controller.notify("executionhandler/error", :message => err.backtrace[0].match(/(.*?)(, Line |:)(\d+):\s(.*)/)[4] + err.message, :line => err.backtrace[0].match(/(.*?)(, Line |:)(\d+):/)[3], :where => err.backtrace[0].match(/(.*?)(, Line |:)(\d+):/)[1])
      end
    rescue => e
      controller.notify("executionhandler/error", :message => err.message)
    end
  end # }}}
  def self::inform_position_change(arguments,ipc={}) # {{{
    controller = arguments[0]
    controller.notify("position/change", ipc)
  end # }}}
  def self::inform_activity_minimal(arguments,what,uuid,label,position) # {{{
    controller = arguments[0]
    controller.notify("activity/#{what}", :'activity-uuid' => uuid, :label => label, :activity => position)
  end # }}}

  def initialize(arguments,position=nil,continue=nil) # {{{
    @controller = arguments[0]
    @handler_continue = continue
    @handler_position = position
    @handler_passthrough = nil
    @handler_activity_uuid = SecureRandom.hex(16)
    @label = ''
    @guard_files = []
    @guard_items = []
    @callback_mutex = Mutex.new
    @callback_closed = false
    @callback_retried = false
  end # }}}

  def additional #{{{
    {
      :attributes => @controller.attributes,
      :documents => @controller.documents,
      :cpee => {
        'base' => @controller.base_url,
        'instance' => @controller.instance_id,
        'instance_url' => @controller.instance_url,
        'instance_url_encoded' => Riddl::Protocols::Utils::escape(@controller.instance_url),
        'instance_uuid' => @controller.uuid
      },
      :task => {
        'label' => @label,
        'id' => @handler_position
      }
    }
  end #}}}

  def cpee_headers(callback) #{{{
    params = []
    params << Riddl::Header.new("CPEE-BASE",@controller.base_url)
    params << Riddl::Header.new("CPEE-INSTANCE",@controller.instance_id)
    params << Riddl::Header.new("CPEE-INSTANCE-URL",@controller.instance_url)
    params << Riddl::Header.new("CPEE-INSTANCE-UUID",@controller.uuid)
    params << Riddl::Header.new("CPEE-CALLBACK",File.join(@controller.instance_url,'callbacks',callback,'/'))
    params << Riddl::Header.new("CPEE-CALLBACK-ID",callback)
    params << Riddl::Header.new("CPEE-ACTIVITY",@handler_position)
    params << Riddl::Header.new("CPEE-LABEL",@label||'')
    params << Riddl::Header.new("CPEE-SIM-TARGET",@controller.attributes['sim_target']) if @controller.attributes['sim_target']
    @controller.attributes.each do |key,value|
      params << Riddl::Header.new("CPEE-ATTR-#{key.to_s.gsub(/_/,'-')}",value)
    end
    params
  end #}}}

  def proto_curl(parameters, dataelements) #{{{
    params = []
    callback = SecureRandom.hex(16)
    (parameters[:arguments] || []).each do |s|
      val = CPEE::ValueHelper::generate(s.value)
      case s.type
        when 'C'
          params << Riddl::Parameter::Complex.new(s.name.to_s,*(s.mimetype ? [s.mimetype,val] : val.split(';',2)))
        when 'H'
          params << Riddl::Header.new(s.name.to_s,val)
        else
          params << Riddl::Parameter::Simple.new(s.name.to_s,val)
      end
    end
    params += cpee_headers(callback)

    status = result = headers = nil
    begin
      tendpoint = @handler_endpoint.sub(/^http(s)?-(get|put|post|delete|patch):/,'http\\1:')
      type = $2 || parameters[:method] || 'post'
      tendpoint.gsub!(/{([^\/\}]+)}/,'\\1')

      client = Riddl::Client.new(tendpoint)

      @handler_passthrough = callback
      @controller.callback(self,callback,:'activity-uuid' => @handler_activity_uuid, :label => @label, :activity => @handler_position)

      status, result, headers = client.request type => params
      @guard_files += result

      if status == 561
        if @controller.attributes['sim_translate']
          gettrans = Riddl::Client.new(@controller.attributes['sim_translate'])
          gtstatus, gtresult, gtheaders = gettrans.get
          if gtstatus >= 200 && gtstatus < 300
            transwhat = case headers['CPEE-SIM-TASKTYPE']
              when 'i'; 'instantiation'
              when 'ir'; 'ipc-receive'
              when 'is'; 'ipc-send'
              else
                'instantiation'
            end
            JSON::parse(gtresult.first.value.read).each do |e|
              if e['type'] == transwhat
                @handler_endpoint = e['endpoint'] if e['endpoint']
                e['arguments']&.each do |k,a|
                  if a.is_a? String
                    hname = a.gsub(/-/,'_')
                    a = headers[hname] if headers[hname]
                  elsif a.is_a? Hash
                    a.each do |k_ht, a_ht|
                      hname = a_ht.gsub(/-/,'_')
                      a[k_ht] = headers[hname] if headers[hname]
                    end
                  end
                  p = params.find{|p| p.name == k }
                  if p.nil?
                    p = Riddl::Parameter::Simple.new(k,'{}')
                    params << p
                  end

                  if a.is_a? String
                    p.value = a
                  elsif a.is_a? Hash
                    ohash = JSON::parse(p.value) rescue {}
                    ohash.merge!(a)
                    p.value = JSON.generate(ohash)
                  end
                end
              end
            end

            order = { 'behavior' => 1, 'url' => 2, 'init' => 3, 'endpoints' => 4, 'attributes' => 5, 'customization' => 6 }
            params.sort!{|a,b| order[a.name].to_i <=> order[b.name].to_i }
          end
        else
          @handler_endpoint = @handler_endpoint_orig
        end
        params.delete_if { |p| p.name == 'original_endpoint' }
      end
    end while status == 561

    if status < 200 || status >= 300
      headers['CPEE_SALVAGE'] = true
      c = result[0]&.value
      c = c.read if c.respond_to? :read
      callback([ Riddl::Parameter::Complex.new('error','application/json',StringIO.new(JSON::generate({ 'status' => status, 'error' => c }))) ], headers, dataelements)
    else
      if headers['CPEE_CALLBACK'] && headers['CPEE_CALLBACK'] == 'true' && result.any?
        headers['CPEE_UPDATE'] = true
        callback result, headers, dataelements
      elsif headers['CPEE_CALLBACK'] && headers['CPEE_CALLBACK'] == 'true' && result.empty?
        if headers['CPEE_INSTANTIATION']
          @controller.notify("task/instantiation", :'activity-uuid' => @handler_activity_uuid, :label => @label, :activity => @handler_position, :endpoint => @handler_endpoint, :received => CPEE::ValueHelper.parse(headers['CPEE_INSTANTIATION']))
        end
        if headers['CPEE_EVENT']
          @controller.notify("task/#{headers['CPEE_EVENT'].gsub(/[^\w_-]/,'')}", :'activity-uuid' => @handler_activity_uuid, :label => @label, :activity => @handler_position, :endpoint => @handler_endpoint)
        end
        # do nothing, later on things will happend
      else
        callback result, headers, dataelements
      end
    end
  end #}}}

  def proto_ready(passthrough,error=nil) #{{{
    params = cpee_headers(passthrough)
    params << Riddl::Header.new("CPEE-READY",'true')
    params << Riddl::Header.new("CPEE-ERROR",error.encode('US-ASCII', :invalid => :replace, :undef => :replace, :replace => '?').gsub(/[^\x20-\x7e]+/,' ')[0,500]) unless error.nil?
    tendpoint = @handler_endpoint.sub(/^http(s)?-(get|put|post|delete|patch):/,'http\\1:').gsub(/{([^\/\}]+)}/,'\\1')
    @controller.callback_ready(tendpoint,params)
  end #}}}

  def activity_handle(passthrough, parameters, dataelements) # {{{
    raise "Wrong endpoint" if @handler_endpoint.nil? || @handler_endpoint.empty?
    @label = parameters[:label]
    @anno = parameters.delete(:annotations) rescue nil
    @controller.notify("activity/calling", :'activity-uuid' => @handler_activity_uuid, :label => @label, :activity => @handler_position, :passthrough => passthrough, :endpoint => @handler_endpoint, :parameters => parameters)
    @controller.notify("activity/annotation", :'activity-uuid' => @handler_activity_uuid, :label => @label, :activity => @handler_position, :annotations => @anno)
    if passthrough.to_s.empty?
      proto_curl parameters, dataelements
    else
      @handler_passthrough = passthrough
      @controller.callback(self,passthrough,:'activity-uuid' => @handler_activity_uuid, :label => @label, :activity => @handler_position)
      proto_ready passthrough
    end
  end # }}}
  def activity_manipulate_handle(parameters) #{{{
    @label = parameters[:label]
    @anno = parameters.delete(:annotations) rescue nil
    @controller.notify("activity/annotation", :'activity-uuid' => @handler_activity_uuid, :label => @label, :activity => @handler_position, :annotations => @anno)
  end #}}}

  def activity_stop # {{{
    @callback_mutex.synchronize do
      @callback_closed = true
      @controller.cancel_callback(@handler_passthrough) unless @handler_passthrough.nil?
    end
  end # }}}
  def activity_passthrough_value # {{{
    @handler_passthrough
  end # }}}

  def activity_uuid #{{{
    @handler_activity_uuid
  end #}}}

  def inform_activity_done # {{{
    @controller.notify("activity/done", :'activity-uuid' => @handler_activity_uuid, :endpoint => @handler_endpoint, :label => @label, :activity => @handler_position)
  end # }}}
  def inform_activity_manipulate # {{{
    @controller.notify("activity/manipulating", :'activity-uuid' => @handler_activity_uuid, :endpoint => @handler_endpoint, :label => @label, :activity => @handler_position)
  end # }}}
  def inform_activity_failed(err) # {{{
    @controller.notify("activity/failed", :'activity-uuid' => @handler_activity_uuid, :endpoint => @handler_endpoint, :label => @label, :activity => @handler_position, :message => err.backtrace[0].match(/(.*?):(\d+):\s(.*)/)[3], :line => err.backtrace[0].match(/(.*?):(\d+):/)[2], :where => err.backtrace[0].match(/(.*?):(\d+):/)[1])
  end # }}}
  def inform_manipulate_change(status,changed_dataelements,changed_endpoints,dataelements,endpoints) # {{{
    unless status.nil?
      @controller.notify("status/change", :'activity-uuid' => @handler_activity_uuid, :endpoint => @handler_endpoint, :label => @label, :activity => @handler_position, :data => { :id => status.id, :message => status.message } )
    end
    unless changed_dataelements.nil? || changed_dataelements.empty?
      de = dataelements.slice(*changed_dataelements).transform_values { |v| enc = CPEE::EvalRuby::Translation::detect_encoding(v); (enc == 'OTHER' ? v : (v.encode('UTF-8',enc) rescue CPEE::EvalRuby::Translation::convert_to_base64(v))) }
      @controller.notify("dataelements/change", :'activity-uuid' => @handler_activity_uuid, :endpoint => @handler_endpoint, :label => @label, :activity => @handler_position, :changed => changed_dataelements, :values => de)
      if @anno && @anno[:_context_data_analysis] && @anno[:_context_data_analysis][:probes] && @anno[:_context_data_analysis][:probes].find{ |p| p.dig(:probe,:extractor_type) == 'intrinsic' }
        @controller.notify("task/probe", :'activity-uuid' => @handler_activity_uuid, :endpoint => @handler_endpoint, :label => @label, :activity => @handler_position, :data => dataelements, :probes => @anno[:_context_data_analysis][:probes])
      end
    end
    unless changed_endpoints.nil? || changed_endpoints.empty?
      @controller.notify("endpoints/change", :'activity-uuid' => @handler_activity_uuid, :endpoint => @handler_endpoint, :label => @label, :activity => @handler_position, :changed => changed_endpoints, :values => endpoints.slice(*changed_endpoints))
    end
  end # }}}

  def vote_sync_after # {{{
    @controller.vote("activity/syncing_after", :'activity-uuid' => @handler_activity_uuid, :endpoint => @handler_endpoint, :activity => @handler_position, :label => @label)
  end # }}}
  def vote_sync_before(parameters=nil) # {{{
    @label = parameters[:label] if parameters.is_a?(Hash) && parameters[:label]
    @controller.vote("activity/syncing_before", :'activity-uuid' => @handler_activity_uuid, :endpoint => @handler_endpoint, :activity => @handler_position, :label => @label, :parameters => parameters) do |changes|
      next unless parameters.is_a?(Hash)
      changes.each do |pointer,value|
        CPEE::JSONPointer::set(parameters, pointer, value)
      rescue => e
        puts "vote change #{pointer} ignored: #{e.message}"
      end
    end
  end # }}}

  def callback(result=nil,options={}, dataelements) #{{{
    @callback_mutex.synchronize do
      next if @callback_closed || @handler_passthrough.nil?

      status, ret, headers = Riddl::Client.new(@controller.url_result_transformation).request 'put' => result
      recv = if status >= 200 && status < 300
        JSON::parse(ret[0].value.read)
      else
        raise "result transformation failed (status #{status})"
      end

      @controller.notify("activity/receiving", :'activity-uuid' => @handler_activity_uuid, :label => @label, :activity => @handler_position, :endpoint => @handler_endpoint, :received => recv)
      if @anno && @anno[:_context_data_analysis] && @anno[:_context_data_analysis][:probes] && @anno[:_context_data_analysis][:probes].find{ |p| p.dig(:probe,:extractor_type) == 'extrinsic' }
        @controller.notify("task/probe", :'activity-uuid' => @handler_activity_uuid, :label => @label, :activity => @handler_position, :endpoint => @handler_endpoint, :received => recv, :data => dataelements, :probes => @anno[:_context_data_analysis]&.[](:probes))
      end

      @guard_files += result
      @guard_files += ret

      if options['CPEE_INSTANTIATION']
        @controller.notify("task/instantiation", :'activity-uuid' => @handler_activity_uuid, :label => @label, :activity => @handler_position, :endpoint => @handler_endpoint, :received => CPEE::ValueHelper.parse(options['CPEE_INSTANTIATION']))
      end
      if options['CPEE_EVENT']
        @controller.notify("task/#{options['CPEE_EVENT'].gsub(/[^\w_-]/,'')}", :'activity-uuid' => @handler_activity_uuid, :label => @label, :activity => @handler_position, :endpoint => @handler_endpoint, :received => recv)
      end
      if options['CPEE_STATUS']
        @controller.notify("activity/status", :'activity-uuid' => @handler_activity_uuid, :label => @label, :activity => @handler_position, :endpoint => @handler_endpoint, :status => options['CPEE_STATUS'])
      end

      if options['CPEE_STATUS'] || options['CPEE_EVENT']
        returnValue = nil
        returnOptions = nil
      else
        returnValue = recv
        returnOptions = options
      end

      if options['CPEE_UPDATE']
        @handler_continue.continue WEEL::Signal::UpdateAgain, returnValue, returnOptions
      else
        @controller.cancel_callback(@handler_passthrough)
        @handler_passthrough = nil
        if options['CPEE_SALVAGE']
          @handler_continue.continue WEEL::Signal::Salvage, returnValue, returnOptions
        elsif options['CPEE_STOP']
          @handler_continue.continue WEEL::Signal::Stop, returnValue, returnOptions
        else
          @handler_continue.continue WEEL::Signal::Proceed, returnValue, returnOptions
        end
      end
    end
  end #}}}

  def callback_retry(err) #{{{
    @callback_mutex.synchronize do
      next true if @callback_closed || @handler_passthrough.nil?
      next false if @callback_retried
      @callback_retried = true
      proto_ready @handler_passthrough, err.message
      true
    end
  end #}}}

  def mem_guard() #{{{
    @guard_files.delete_if do |p|
      if p&.respond_to?(:close)
        p.close
      elsif  p&.value&.respond_to?(:close)
        p.value.close
      end
      true
    end
    ### Only do it when you want always the least mem used, but it been 4 times slower
    # GC.start
  end #}}}

  def code_error_handling(ret,where,what=RuntimeError) #{{{
    raise 'external script handler probably not running' if ret.empty?
    sig = ret.find{|e| e.name == "signal" }.value
    sigt = ret.find{|e| e.name == "signal_text" }.value
    case sig
      when 'Signal::Again'; throw WEEL::Signal::Again
      when 'Signal::Error'; raise what, '', [where + ' ' + sigt]
      when 'Signal::Stop'; raise WEEL::Signal::Stop
      when 'Signal::SyntaxError'; raise SyntaxError, '', [where + ' ' + sigt]
      else
        raise 'something bad happened, but we dont know what.'
    end
  end #}}}

  def argument_transform_value(obj, struct)
    return nil unless obj.is_a?(Array) || obj.is_a?(Hash) || obj.is_a?(WEEL::ProcString)
    case obj
      when Hash
        obj.each { |k, v| ret = argument_transform_value(v, struct); obj[k] = ret unless ret.nil? }
        nil
      when Array
        obj.each_with_index { |v,i| ret = argument_transform_value(v, struct); obj[i] = ret unless ret.nil?  }
        nil
      when WEEL::ProcString
        argument_eval obj.code, struct
    end
  end

  def argument_eval(__code,__struct)
    send = []
    send.push Riddl::Parameter::Simple::new('code',__code)
    send.push Riddl::Parameter::Complex::new('dataelements','application/json', JSON::generate(__struct.data))
    send.push Riddl::Parameter::Complex::new('local','application/json', JSON::generate(__struct.local)) if __struct.local.any?
    send.push Riddl::Parameter::Complex::new('endpoints','application/json', JSON::generate(__struct.endpoints))
    send.push Riddl::Parameter::Complex::new('additional','application/json', JSON::generate(__struct.additional))

    status, ret, headers = Riddl::Client.new(@controller.url_code).request 'put' => send
    recv = if status >= 200 && status < 300
      ret.empty? ? nil : JSON::parse(ret[0].value.read)
    else
      code_error_handling ret, 'Parameter ' + __code
    end
    recv
  end

  def prepare(__lock,__dataelements,__endpoints,__status,__local,__additional,__code,__exec_endpoints,__exec_parameters) #{{{
    __struct = if __code
      manipulate(true,__lock,__dataelements,__endpoints,__status,__local,__additional,__code,'prepare')
    else
      WEEL::ReadStructure.new(__dataelements,__endpoints,__local,__additional)
    end
    @handler_endpoint = __exec_endpoints.is_a?(Array) ? __exec_endpoints.map{ |ep| __struct.endpoints[ep] }.compact : __struct.endpoints[__exec_endpoints]
    if @controller.attributes['sim_engine']
      @handler_endpoint_orig = @handler_endpoint
      @handler_endpoint = @controller.attributes['sim_engine'].to_s + '?original_endpoint=' + Riddl::Protocols::Utils::escape(@handler_endpoint)
    end
    __params = __exec_parameters.dup
    __params[:arguments] = __params[:arguments].dup if __params[:arguments]
    __params[:arguments]&.map! do |__ele|
      __tmp = __ele.dup
      if __tmp.value.is_a?(WEEL::ProcString)
        __tmp.value = argument_eval(__tmp.value.code, __struct)
      elsif __tmp.value.is_a?(Array) || __tmp.value.is_a?(Hash)
        argument_transform_value __tmp.value, __struct
      end
      __tmp
    end
    __params
  end #}}}
  def test_condition(__eid,__dataelements,__endpoints,__local,__additional,__code,__args={},__props={}) #{{{
    send = []
    send.push Riddl::Parameter::Simple::new('code',__code)
    send.push Riddl::Parameter::Complex::new('dataelements','application/json', JSON::generate(__dataelements))
    send.push Riddl::Parameter::Complex::new('local','application/json', JSON::generate(__local)) if __local
    send.push Riddl::Parameter::Complex::new('endpoints','application/json', JSON::generate(__endpoints))
    send.push Riddl::Parameter::Complex::new('additional','application/json', JSON::generate(__additional))

    status, ret, headers = Riddl::Client.new(@controller.url_code).request 'put' => send
    __struct = if status >= 200 && status < 300
      ret.empty? ? nil : JSON::parse(ret[0].value.read)
    else
      code_error_handling ret, 'Condition ' + __code, WEEL::Signal::Error
    end
    __struct = 'false' unless __struct
    __struct = (__struct == 'false' || __struct == 'null' || __struct == 'nil' || __struct == false ? false : true)

    @controller.notify("gateway/decide", :eid => __eid, :instance_uuid => @controller.uuid, :code => __code, :condition => __struct, **__props)
    @controller.notify("gateway/annotation", :eid => __eid, :'activity-uuid' => @handler_activity_uuid, :label => @label, :activity => @handler_position, :annotations => {})
    __struct
  end #}}}
  def manipulate(__readonly,__lock,__dataelements,__endpoints,__status,__local,__additional,__code,__where,__result=nil,__options=nil) #{{{
    __lock.synchronize do
      send = []
      send.push  Riddl::Parameter::Simple::new('code',__code)
      send.push  Riddl::Parameter::Complex::new('dataelements','application/json', JSON::generate(__dataelements))
      send.push  Riddl::Parameter::Complex::new('local','application/json', JSON::generate(__local)) if __local
      send.push  Riddl::Parameter::Complex::new('endpoints','application/json', JSON::generate(__endpoints))
      send.push  Riddl::Parameter::Complex::new('additional','application/json', JSON::generate(__additional))
      send.push  Riddl::Parameter::Complex::new('status','application/json', JSON::generate(__status)) if __status
      send.push  Riddl::Parameter::Complex::new('call_result','application/json', JSON::generate(__result))
      send.push  Riddl::Parameter::Complex::new('call_headers','application/json', JSON::generate(__options))

      stat, ret, headers = Riddl::Client.new(@controller.url_code).request 'put' => send

      if stat >= 200 && stat < 300
        ret.shift # drop result
        signal = changed_status = nil
        changed_dataelements = changed_local = changed_endpoints = []
        signal = ret.shift.value if ret.any? && ret[0].name == 'signal'
        changed_dataelements = JSON::parse(ret.shift.value.read) if ret.any? && ret[0].name == 'changed_dataelements'
        changed_endpoints = JSON::parse(ret.shift.value.read) if ret.any? && ret[0].name == 'changed_endpoints'
        changed_status = JSON::parse(ret.shift.value.read) if ret.any? && ret[0].name == 'changed_status'

        __struct = if __readonly
          WEEL::ReadStructure.new(__dataelements,__endpoints,__local,__additional)
        else
          WEEL::ManipulateStructure.new(__dataelements, __endpoints, __status, __local, __additional)
        end
        __struct.update(changed_dataelements,changed_endpoints,changed_status)

        __struct
      else
        code_error_handling ret, __where
      end
    end
  end #}}}

  def split_branches(eid, branches = []) # factual, so for inclusive or [[a],[b],[c,d,e]] {{{
    payload = { :instance_uuid => @controller.uuid, :eid => eid.to_s }
    payload[:branches] = branches.length if branches.length > 0
    @controller.notify("gateway/split", payload )
  end #}}}
  def join_branches(eid, branches = []) # factual, so for inclusive or [[a],[b],[c,d,e]] {{{
    payload = { :instance_uuid => @controller.uuid, :eid => eid.to_s }
    payload[:branches] = branches if branches.length > 0
    payload[:branches_length] = branches.length if branches.length > 0
    @controller.notify("gateway/join", payload )
  end #}}}
end
