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

require_relative 'fail'
require_relative 'value_helper'
require 'json'
require 'erb'
require 'yaml'

Encoding.default_external = 'UTF-8'

module CPEE
  module Properties

    def self::implementation(id,opts)
      Proc.new do
        if CPEE::Persistence::exists?(id,opts)
          run CPEE::Properties::Get, id, opts if get
          run CPEE::Properties::Patch, id, opts if patch 'set-some-properties'
          run CPEE::Properties::Put, id, opts if put 'set-some-properties'
          on resource 'state' do
            run CPEE::Properties::GetStateMachine, id, opts if get 'machine'
            run CPEE::Properties::GetState, id, opts if get
            run CPEE::Properties::PutState, id, opts if put 'state'
            on resource '@changed' do
              run CPEE::Properties::GetStateChanged, id, opts if get
            end
          end
          on resource 'status' do
            run CPEE::Properties::GetStatus, id, opts if get
            run CPEE::Properties::PutStatus, id, opts if put 'status'
            on resource 'id' do
              run CPEE::Properties::GetStatusID, id, opts if get
            end
            on resource 'message' do
              run CPEE::Properties::GetStatusMessage, id, opts if get
            end
          end
          on resource 'executionhandler' do
            run CPEE::Properties::GetExecutionHandler, id, opts if get
            run CPEE::Properties::PutExecutionHandler, id, opts if put 'executionhandler'
          end
          on resource 'positions' do
            run CPEE::Properties::GetPositions, id, opts if get
            run CPEE::Properties::PatchPositions, id, opts if patch 'positions'
            run CPEE::Properties::PutPositions, id, opts if put 'positions'
            run CPEE::Properties::PostPositions, id, opts if post 'position'
            on resource do
              run CPEE::Properties::GetDetail, 'positions', id, opts if get
              run CPEE::Properties::SetDetail, id, opts if put 'detail'
              run CPEE::Properties::DelDetail, id, opts if delete
              on resource '@passthrough' do
                run CPEE::Properties::GetPt, id, opts if get
              end
            end
          end
          %w{dataelements documents endpoints attributes}.each do |ele|
            on resource ele do
              run CPEE::Properties::GetItems, ele, id, opts if get
              run CPEE::Properties::PatchItems, ele, id, opts if patch ele
              run CPEE::Properties::PutItems, ele, id, opts if put ele
              run CPEE::Properties::PostItem, ele, id, opts if post ele[0..-2]
              on resource do
                run CPEE::Properties::GetItem, ele, id, opts if get
                run CPEE::Properties::SetItem, ele, id, opts if put 'string'
                run CPEE::Properties::DelItem, ele, id, opts if delete
              end
            end
          end
          on resource 'dsl' do
            run CPEE::Properties::GetComplex, 'dsl', 'text/plain', id, opts if get
          end
          on resource 'dslx' do
            run CPEE::Properties::GetComplex, 'dslx', 'text/xml', id, opts if get
            run CPEE::Properties::PutDescription, id, opts, true if put 'dslx'
          end
          on resource 'description' do
            run CPEE::Properties::GetComplex, 'description', 'text/xml', id, opts if get
            run CPEE::Properties::PutDescription, id, opts, false if put 'description'
          end
          on resource 'transformation' do
            run CPEE::Properties::GetTransformation, id, opts if get
            run CPEE::Properties::PutTransformation, id, opts if put 'transformation'
          end
        else
          run CPEE::FAIL
        end
      end
    end

    class Get < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        doc = XML::Smart::open_unprotected(opts[:properties_empty])
        doc.register_namespace 'p', 'http://cpee.org/ns/properties/2.0'
        doc.find('/p:properties/p:state').first.text = CPEE::Persistence::extract_item(id,opts,'state')
        doc.find('/p:properties/p:state/@changed').first.value = CPEE::Persistence::extract_item(id,opts,'state/@changed')
        doc.find('/p:properties/p:status/p:id').first.text = CPEE::Persistence::extract_item(id,opts,'status/id')
        doc.find('/p:properties/p:status/p:message').first.text = CPEE::Persistence::extract_item(id,opts,'status/message')
        doc.find('/p:properties/p:executionhandler').first.text = CPEE::Persistence::extract_item(id,opts,'executionhandler')
        %w{dataelements documents endpoints attributes}.each do |item|
          des = doc.find("/p:properties/p:#{item}").first
          CPEE::Persistence::extract_list(id,opts,item).each{ |de| des.add(*de) }
        end
        des = doc.find("/p:properties/p:positions").first
        CPEE::Persistence::extract_set(id,opts,'positions').each do |de|
          node = des.add(*de)
          if pt = CPEE::Persistence::extract_item(id,opts,File.join('positions',de[0],'@passthrough'))
            node.attributes['passthrough'] = pt
          end
        end
        doc.find('/p:properties/p:dsl').first.text = CPEE::Persistence::extract_item(id,opts,'dsl')
        if val = CPEE::Persistence::extract_item(id,opts,'dslx') #{{{
          doc.find('/p:properties/p:dslx').first.add XML::Smart::string(val).root rescue nil
        end #}}}
        if val = CPEE::Persistence::extract_item(id,opts,'description') #{{{
          d = XML::Smart::string(val).root rescue nil
          if d.nil?
            doc.find('/p:properties/p:description').first.text = val
          else
            doc.find('/p:properties/p:description').first.add d
          end
        end #}}}
        doc.find('/p:properties/p:transformation/p:description').first.text = CPEE::Persistence::extract_item(id,opts,'transformation/description')
        doc.find('/p:properties/p:transformation/p:dataelements').first.text = CPEE::Persistence::extract_item(id,opts,'transformation/dataelements')
        doc.find('/p:properties/p:transformation/p:endpoints').first.text = CPEE::Persistence::extract_item(id,opts,'transformation/endpoints')
        doc.find('/p:properties/p:transformation/p:description/@type').first.text = CPEE::Persistence::extract_item(id,opts,'transformation/description/@type')
        doc.find('/p:properties/p:transformation/p:dataelements/@type').first.text = CPEE::Persistence::extract_item(id,opts,'transformation/dataelements/@type')
        doc.find('/p:properties/p:transformation/p:endpoints/@type').first.text = CPEE::Persistence::extract_item(id,opts,'transformation/endpoints/@type')
        doc.find('/p:properties/p:transformation/p:dslx').first.text = CPEE::Persistence::extract_item(id,opts,'transformation/dslx') || ''
        ttype, text = PutTransformation::stored_dslx(id,opts)
        doc.find('/p:properties/p:transformation/p:dslx/@type').first.text = ttype
        doc.find('/p:properties/p:transformation/p:dslx').first.attributes['extension'] = text
        Riddl::Parameter::Complex.new('properties','application/xml',doc.to_s)
      end
    end #}}}
    class Patch < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        if opts[:statemachine].readonly? id
          @status = 423
        elsif opts[:statemachine].final? id
          @status = 410
        else
          doc = XML::Smart::string(@p[0].value.read)
          doc.register_namespace 'p', 'http://cpee.org/ns/properties/2.0'
          if (node = doc.find('/p:properties/p:status')).any?
            CPEE::Properties::PutStatus::set id, opts, node.first.dump
          end
          if (node = doc.find('/p:properties/p:executionhandler')).any?
            if doc.find('/p:properties/p:description/* | /p:properties/p:dslx/*').any?
              CPEE::Properties::PutExecutionHandler::set id, opts, node.first.text, false
            else
              CPEE::Properties::PutExecutionHandler::set id, opts, node.first.text
            end
          end

          %w{dataelements documents endpoints attributes}.each do |item|
            if (node = doc.find('/p:properties/p:' + item)).any?
              CPEE::Properties::PatchItems::set item, id, opts, node.first.dump
            end
          end

          if (node = doc.find('/p:properties/p:transformation')).any?
            CPEE::Properties::PutTransformation::set id, opts, node.first.dump, doc.find('/p:properties/p:description/* | /p:properties/p:dslx/*').empty?
            CPEE::Persistence::wait(opts)
          end
          if (node = doc.find('/p:properties/p:dslx/*')).any?
            CPEE::Properties::PutDescription::set id, opts, node.first.dump, true
          elsif (node = doc.find('/p:properties/p:description/*')).any?
            CPEE::Properties::PutDescription::set id, opts, node.first.dump
          end

          if (node = doc.find('/p:properties/p:positions')).any?
            if node.first.find('p:*').any?
              CPEE::Properties::PatchPositions::set id, opts, node.first.dump
            end
          end
          CPEE::Persistence::wait(opts)

          if (node = doc.find('/p:properties/p:state')).any?
            CPEE::Properties::PutState::run id, opts, node.first.text
          end
        end
      end
    end #}}}
    class Put < Riddl::Implementation #{{{
      def self::change_first(id,opts,doc)
        if (node = doc.find('/*/p:status')).any?
          CPEE::Properties::PutStatus::set id, opts, node.first.dump
        end
        if (node = doc.find('/*/p:executionhandler')).any?
          CPEE::Properties::PutExecutionHandler::set id, opts, node.first.text, false
        end

        %w{dataelements documents endpoints attributes}.each do |item|
          if (node = doc.find('/*/p:' + item)).any?
            CPEE::Properties::PutItems::set item, id, opts, node.first.dump
          end
        end

        if (node = doc.find('/*/p:transformation')).any?
          CPEE::Properties::PutTransformation::set id, opts, node.first.dump, doc.find('/*/p:description/* | /*/p:dslx/*').empty?
          CPEE::Persistence::wait(opts)
        end
        if (node = doc.find('/*/p:dslx/*')).any?
          CPEE::Properties::PutDescription::set id, opts, node.first.dump, true
        elsif (node = doc.find('/*/p:description/*')).any?
          CPEE::Properties::PutDescription::set id, opts, node.first.dump
        end

        if (node = doc.find('/*/p:positions')).any?
          if node.first.find('p:*').any?
            CPEE::Properties::PutPositions::set id, opts, node.first.dump
          end
        end
        CPEE::Persistence::wait(opts)
      end

      def self::change_last(id,opts,doc)
        if (node = doc.find('/*/p:state')).any?
          CPEE::Properties::PutState::run id, opts, node.first.text
        end
      end

      def response
        id = @a[0]
        opts = @a[1]
        if opts[:statemachine].readonly? id
          @status = 423
        elsif opts[:statemachine].final? id
          @status = 410
        else
          doc = XML::Smart::string(@p[0].value.read)
          doc.register_namespace 'p', 'http://cpee.org/ns/properties/2.0'
          CPEE::Properties::Put::change_first(id,opts,doc)
          CPEE::Properties::Put::change_last(id,opts,doc)
        end
      end
    end #}}}
    class GetState < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        Riddl::Parameter::Simple.new('value',CPEE::Persistence::extract_item(id,opts,'state'))
      end
    end #}}}
    class PutState < Riddl::Implementation #{{{
      def self::set(id,opts,state)
        CPEE::Persistence::set_item(id,opts,'state',:state => state)
      end

      def self::run(id,opts,state)
        case state
          when 'running'
            seh = Object.const_get('CPEE::ExecutionHandler::' + CPEE::Persistence::extract_item(id,opts,'executionhandler').capitalize)
            seh::prepare(id,opts)
            seh::run(id,opts)
          when 'stopping'
            seh = Object.const_get('CPEE::ExecutionHandler::' + CPEE::Persistence::extract_item(id,opts,'executionhandler').capitalize)
            if seh::stop(id,opts) # process is not running anyway, so change redis
              CPEE::Persistence::extract_set(id,opts,'callbacks').each do |key,_|
                CPEE::Message::send(:'callback-end',key,opts[:url],id,{},{},{},opts[:redis])
              end
              PutState::set id, opts, 'stopped'
            end
          else
            PutState::set id, opts, state
        end
      end

      def response
        id = @a[0]
        opts = @a[1]
        state = @p[0].value
        if opts[:statemachine].setable? id, state
          PutState::run id, opts, state
        else
          @status = 422
        end
        nil
      end
    end #}}}
    class GetStateMachine < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        Riddl::Parameter::Complex.new('statemachine','text/xml',File.read(opts[:states]))
      end
    end #}}}
    class GetStateChanged < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        Riddl::Parameter::Simple.new('state',CPEE::Persistence::extract_item(id,opts,'state/@changed'))
      end
    end #}}}
    class GetStatus < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        doc = XML::Smart::open_unprotected(opts[:properties_empty])
        doc.register_namespace 'p', 'http://cpee.org/ns/properties/2.0'
        des = doc.find('/p:properties/p:status').first
        des.find('p:id').first.text = CPEE::Persistence::extract_item(id,opts,'status/id')
        des.find('p:message').first.text = CPEE::Persistence::extract_item(id,opts,'status/message')
        Riddl::Parameter::Complex.new('status','text/xml',des.to_doc.to_s)
      end
    end #}}}
    class PutStatus < Riddl::Implementation #{{{
      EXPOSITION_ONLY = 18510501

      def self::set(id,opts,xml)
        doc = XML::Smart::string(xml)
        doc.register_namespace 'p', 'http://cpee.org/ns/properties/2.0'
        sid = doc.find('string(/p:status/p:id)').to_i
        return if sid == EXPOSITION_ONLY
        CPEE::Persistence::set_item(id,opts,'status',:id => sid, :message => doc.find('string(/p:status/p:message)'))
      end

      def self::expositions(id,opts,expositions)
        return if expositions.empty?
        attrs = CPEE::Persistence::extract_list(id,opts,'attributes').to_h
        expositions.each do |info,body|
          content = {
            :exposition => body,
            :info => info,
            :attributes => attrs
          }
          CPEE::Message::send(:event,'status/exposition',File.join(opts[:url],'/'),id,attrs['uuid'],attrs['info'],content,opts[:redis])
        end
      end

      def response
        id = @a[0]
        opts = @a[1]
        if opts[:statemachine].readonly? id
          @status = 423
        elsif opts[:statemachine].final? id
          @status = 410
        else
          begin
            expositions = @p[1..-1].each_slice(2).map do |info,body|
              [JSON.parse(info.value.read), body.value.read]
            end
          rescue JSON::ParserError => e
            @status = 400
            return Riddl::Parameter::Complex.new('error','text/plain','exposition_info is not valid JSON: ' + e.message)
          end
          PutStatus::set id, opts, @p[0].value.read
          PutStatus::expositions id, opts, expositions
        end
        nil
      end
    end #}}}
    class GetStatusID < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        Riddl::Parameter::Simple.new('value',CPEE::Persistence::extract_item(id,opts,'status/id'))
      end
    end #}}}
    class GetStatusMessage < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        Riddl::Parameter::Simple.new('value',CPEE::Persistence::extract_item(id,opts,'status/message'))
      end
    end #}}}
    class GetExecutionHandler < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        Riddl::Parameter::Simple.new('value',CPEE::Persistence::extract_item(id,opts,'executionhandler'))
      end
    end #}}}
    class PutExecutionHandler < Riddl::Implementation #{{{
      def self::known?(hw)
        CPEE::ExecutionHandler.constants.include?(hw.capitalize.to_sym)
      end
      def self::set(id,opts,hw,transform=true)
        return unless known?(hw)
        CPEE::Persistence::set_item(id,opts,'executionhandler',:executionhandler => hw)
        if transform
          desc = CPEE::Persistence::extract_item(id,opts,'description')
          dslx = CPEE::Persistence::extract_item(id,opts,'dslx')
          endpoints = CPEE::Persistence::extract_list(id,opts,'endpoints')
          xml = XML::Smart::string(dslx)
          xml.register_namespace 'd', 'http://cpee.org/ns/description/1.0'
          dsl = Object.const_get('CPEE::ExecutionHandler::' + hw.capitalize)::dslx_to_dsl(xml,endpoints)
          CPEE::Persistence::set_item(id,opts,'description',
            :description => xml,
            :dslx => dslx,
            :dsl => dsl
          )
        end
      end
      def response
        id = @a[0]
        opts = @a[1]
        if opts[:statemachine].readonly? id
          @status = 423
        elsif opts[:statemachine].final? id
          @status = 410
        elsif !PutExecutionHandler::known?(@p[0].value)
          @status = 422
        else
          PutExecutionHandler::set(id,opts,@p[0].value)
        end
        nil
      end
    end #}}}
    class GetItems < Riddl::Implementation #{{{
      def response
        item = @a[0]
        id = @a[1]
        opts = @a[2]
        doc = XML::Smart::open_unprotected(opts[:properties_empty])
        doc.register_namespace 'p', 'http://cpee.org/ns/properties/2.0'
        des = doc.find("/p:properties/p:#{item}").first
        CPEE::Persistence::extract_list(id,opts,item).each{ |de| des.add(*de) }
        Riddl::Parameter::Complex.new(item,'text/xml',des.to_doc.to_s)
      end
    end #}}}
    class PatchItems < Riddl::Implementation #{{{
      def self::set_list(id,opts,item,values,diff=false,delete=false,deletions=[])
        # the description (e.g. bpmn) is laid out in the direction of the theme, so it has to follow
        old = CPEE::Persistence::extract_item(id,opts,'attributes/theme_direction')
        new = diff || values.has_key?('theme_direction') ? values['theme_direction'] : old
        CPEE::Persistence::set_list(id,opts,item,values,diff,delete,deletions)
        PutTransformation::direction_changed(id,opts) if item == 'attributes' && new != old
      end
      def self::set_hash(item, id, opts, val)
        CPEE::Persistence::set_list(id,opts,item,val)
      end
      def self::set(item, id, opts, xml)
        doc = XML::Smart::string(xml)
        val = doc.find("/*/*").map do |ele|
          [ele.qname.name, ele.text]
        end.to_h
        PatchItems::set_list(id,opts,item,val)
      end

      def response
        item = @a[0]
        id = @a[1]
        opts = @a[2]
        if opts[:statemachine].readonly? id
          @status = 423
        elsif opts[:statemachine].final? id
          @status = 410
        else
          begin
            PatchItems::set(item,id,opts,@p[0].value.read)
          rescue
            @status = 400
          end
        end
        nil
      end
    end #}}}
    class PutItems < Riddl::Implementation #{{{
      def self::set(item,id,opts,xml)
        doc = XML::Smart::string(xml)
        val = {}
        doc.find("/*/*").each do |ele|
          val[ele.qname.name] = ele.text unless val.has_key?(ele.qname.name)
        end
        PatchItems::set_list(id,opts,item,val,true,true)
      end

      def response
        item = @a[0]
        id = @a[1]
        opts = @a[2]
        if opts[:statemachine].readonly? id
          @status = 423
        elsif opts[:statemachine].final? id
          @status = 410
        else
          begin
            PutItems::set(item,id,opts,@p[0].value.read)
          rescue
            @status = 400
          end
        end
        nil
      end
    end #}}}
    class PostItem < Riddl::Implementation #{{{
      def response
        item = @a[0]
        id = @a[1]
        opts = @a[2]
        if opts[:statemachine].readonly? id
          @status = 423
        elsif opts[:statemachine].final? id
          @status = 410
        else
          begin
            doc = XML::Smart::string(@p[0].value.read)
            val = doc.find("/*").map do |ele|
              [ele.qname.name, ele.text]
            end.to_h
            if not CPEE::Persistence::extract_item(id,opts,File.join(@r.first,val.keys.first))
              PatchItems::set_list(id,opts,item,val)
              Riddl::Parameter::Simple.new('id',val.keys.first)
            else
              @status= 409
            end
          rescue => e
            @status = 400
          end
        end
        nil
      end
    end #}}}
    class GetItem < Riddl::Implementation #{{{
      def response
        item = @a[0]
        id = @a[1]
        opts = @a[2]
        if val = CPEE::Persistence::extract_item(id,opts,@r.join('/'))
          Riddl::Parameter::Simple.new('value',val)
        else
          @status = 404
        end
      end
    end #}}}
    class SetItem < Riddl::Implementation #{{{
      def response
        item = @a[0]
        id = @a[1]
        opts = @a[2]
        val = { @r.last => @p[0].value }
        if CPEE::Persistence::extract_item(id,opts,@r.join('/'))
          PatchItems::set_list(id,opts,item,val)
        else
          @status = 404
        end
        nil
      end
    end #}}}
    class DelItem < Riddl::Implementation #{{{
      def response
        item = @a[0]
        id = @a[1]
        opts = @a[2]
        val = { @r.last => nil }
        if opts[:statemachine].readonly? id
          @status = 423
        elsif opts[:statemachine].final? id
          @status = 410
        else
          if CPEE::Persistence::extract_item(id,opts,@r.join('/'))
            PatchItems::set_list(id,opts,item,val,false,true,val.keys)
          else
            @status = 404
          end
        end
        nil
      end
    end #}}}

    class GetComplex < Riddl::Implementation #{{{
      def response
        item = @a[0]
        mime = @a[1]
        id = @a[2]
        opts = @a[3]
        if val = CPEE::Persistence::extract_item(id,opts,@r.join('/'))
          mime = 'text/plain' if mime == 'text/xml' && (XML::Smart::string(val) rescue nil).nil? # a description can be any model type, e.g. text
          Riddl::Parameter::Complex.new(item,mime,val)
        else
          @status = 404
        end
      end
    end #}}}

    class GetPositions < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        doc = XML::Smart::open_unprotected(opts[:properties_empty])
        doc.register_namespace 'p', 'http://cpee.org/ns/properties/2.0'
        des = doc.find("/p:properties/p:positions").first
        CPEE::Persistence::extract_set(id,opts,'positions').each do |de|
          node = des.add(*de)
          if pt = CPEE::Persistence::extract_item(id,opts,File.join('positions',de[0],'@passthrough'))
            node.attributes['passthrough'] = pt
          end
        end
        Riddl::Parameter::Complex.new('positions','text/xml',des.to_doc.to_s)
      end
    end #}}}
    class PatchPositions < Riddl::Implementation #{{{
      def self::set(id,opts,xml)
        doc = XML::Smart::string(xml)
        content = {}
        doc.find("/*/*").map do |ele|
          val = { 'position' => ele.qname.name }
          val['passthrough'] = ele.attributes['passthrough'] if ele.attributes['passthrough']
          content[ele.text] ||= []
          content[ele.text] << val
        end
        CPEE::Persistence::set_item(id,opts,'position',content)
      end

      def response
        id = @a[0]
        opts = @a[1]
        if opts[:statemachine].readonly? id
          @status = 423
        elsif opts[:statemachine].final? id
          @status = 410
        else
          begin
            PatchPositions::set(id,opts,@p[0].value.read)
          rescue => e
            @status = 400
          end
        end
        nil
      end
    end #}}}
    class PutPositions < Riddl::Implementation #{{{
      def PutPositions::set(id,opts,xml)
        doc = XML::Smart::string(xml)
        content = {}
        newkeys = []
        doc.find("/*/*").map do |ele|
          val = { 'position' => ele.qname.name }
          val['passthrough'] = ele.attributes['passthrough'] if ele.attributes['passthrough']
          content[ele.text] ||= []
          content[ele.text] << val
          newkeys << ele.qname.name
        end
        oldkeys = CPEE::Persistence::extract_set(id,opts,'positions').to_h.keys
        del = oldkeys - newkeys
        del.each do |key|
          val = { 'position' => key }
          content['unmark'] ||= []
          content['unmark'] << val
        end
        CPEE::Persistence::set_item(id,opts,'position',content)
      end

      def response
        id = @a[0]
        opts = @a[1]
        if opts[:statemachine].readonly? id
          @status = 423
        elsif opts[:statemachine].final? id
          @status = 410
        else
          begin
            PutPositions::set(id,opts,@p[0].value.read)
          rescue => e
            @status = 400
          end
        end
        nil
      end
    end #}}}
    class PostPositions < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        if opts[:statemachine].readonly? id
          @status = 423
        elsif opts[:statemachine].final? id
          @status = 410
        else
          begin
            doc = XML::Smart::string(@p[0].value.read)
            if not CPEE::Persistence::extract_item(id,opts,File.join('positions',doc.root.qname.name))
              content = {}
              content[doc.root.text] = [{ 'position' => doc.root.qname.name }]
              content[doc.root.text][0]['passthrough'] = doc.root.attributes['passthrough'] if doc.root.attributes['passthrough']
              CPEE::Persistence::set_item(id,opts,'position',content)
            else
              @status= 409
            end
            Riddl::Parameter::Simple.new('id',doc.root.qname.name)
          rescue => e
            @status = 400
          end
        end
        nil
      end
    end #}}}
    class GetDetail < Riddl::Implementation #{{{
      def response
        item = @a[0]
        id = @a[1]
        opts = @a[2]
        if val = CPEE::Persistence::extract_item(id,opts,@r.join('/'))
          Riddl::Parameter::Simple.new('value',val)
        else
          @status = 404
        end
      end
    end #}}}
    class SetDetail < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        if CPEE::Persistence::extract_item(id,opts,@r.join('/'))
          CPEE::Persistence::set_item(id,opts,'position',@p[0].value => [ { 'position' => @r.last } ])
        else
          @status = 404
        end
        nil
      end
    end #}}}
    class DelDetail < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        if CPEE::Persistence::extract_item(id,opts,@r.join('/'))
          CPEE::Persistence::set_item(id,opts,'position','unmark' => [ { 'position' => @r.last } ])
        else
          @status = 404
        end
        nil
      end
    end #}}}
    class GetPt < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        if val = CPEE::Persistence::extract_item(id,opts,@r.join('/'))
          Riddl::Parameter::Simple.new('value',val)
        else
          @status = 404
        end
      end
    end #}}}

    class PutDescription < Riddl::Implementation #{{{
      def self::transform(descxml,tdesc,tdesctype,tdata,tdatatype,tendp,tendptype,hw,id,opts) #{{{
        desc = XML::Smart::string(descxml) rescue nil
        if desc.nil?
          if descxml.empty?
            tdesctype = tdatatype = tendptype = 'clean'
          end
        else
          desc.register_namespace  'p', 'http://cpee.org/ns/description/1.0'
          if desc.root.children.empty?
            tdesctype = tdatatype = tendptype = 'clean'
          end
        end

        dslx = nil
        dsl = nil
        de = {}
        ep = {}

        ### endpoints extraction
        addit = if tendptype == 'rest' && !tendp.empty?
          srv = Riddl::Client.new(tendp)
          status, res = srv.post [
            desc.nil? ? Riddl::Parameter::Complex.new("description","text/plain",descxml) : Riddl::Parameter::Complex.new("description","text/xml",descxml),
            Riddl::Parameter::Simple.new("type","endpoints")
          ]
          if status >= 200 && status < 300
            res
          else
            raise 'Could not extract endpoints'
          end
        elsif tendptype == 'xslt' && !tendp.empty?
          trans = XML::Smart::open_unprotected(tendp.text)
          desc.transform_with(trans)
        elsif tendptype == 'clean'
          []
        else
          nil
        end
        unless addit.nil?
          addit.each_slice(2).each do |k,v|
            ep[k.value.to_sym] = v.value
          end
        end

        ### description transformation, including dslx to dsl
        addit = if tdesctype == 'copy' || tdesc.empty?
          desc || ''
        elsif tdesctype == 'rest' && !tdesc.empty?
          srv = Riddl::Client.new(tdesc)
          status, res = srv.post [
            desc.nil? ? Riddl::Parameter::Complex.new("description","text/plain",descxml) : Riddl::Parameter::Complex.new("description","text/xml",descxml),
            Riddl::Parameter::Simple.new("type","description")
          ]
          if status >= 200 && status < 300
            XML::Smart::string(res[0].value.read)
          else
            raise 'Could not extract dslx'
          end
        elsif tdesctype == 'xslt' && !tdesc.empty?
          trans = XML::Smart::open_unprotected(tdesc)
          desc.transform_with(trans)
        elsif tdesctype == 'clean'
          XML::Smart::open_unprotected(opts[:empty_dslx])
        else
          nil
        end
        unless addit.nil?
          dslx = addit.to_s
          dsl = Object.const_get('CPEE::ExecutionHandler::' + hw.capitalize)::dslx_to_dsl(addit,CPEE::Persistence::extract_list(id,opts,'endpoints').to_h.merge(ep))
        end

        ### dataelements extraction
        addit = if tdatatype == 'rest' && !tdata.empty?
          srv = Riddl::Client.new(tdata)
          status, res = srv.post [
            desc.nil? ? Riddl::Parameter::Complex.new("description","text/plain",descxml) : Riddl::Parameter::Complex.new("description","text/xml",descxml),
            Riddl::Parameter::Simple.new("type","dataelements")
          ]
          if status >= 200 && status < 300
            res
          else
            raise 'Could not extract dataelements'
          end
        elsif tdatatype == 'xslt' && !tdata.empty?
          trans = XML::Smart::open_unprotected(tdata)
          desc.transform_with(trans)
        elsif tdatatype == 'clean'
          []
        else
          nil
        end
        unless addit.nil?
          addit.each_slice(2).each do |k,v|
            de[k.value.to_sym] = v.value
          end
        end

        [dslx, dsl, de, ep]
      end #}}}

      def self::backtransform(xml,dslx,tdslx,tdslxtype) #{{{
        # description from a directly set dslx, nil means keep the current description
        case tdslxtype
          when 'rest'
            return nil if tdslx.nil? || tdslx.empty?
            srv = Riddl::Client.new(tdslx)
            status, res = srv.post [
              Riddl::Parameter::Complex.new("description","text/xml",dslx), # the service distinguishes directions by path, e.g. /bpmn2/cpee/
              Riddl::Parameter::Simple.new("type","description")
            ]
            if status >= 200 && status < 300
              res[0].value.read
            else
              raise 'Could not backtransform dslx'
            end
          when 'xslt'
            return nil if tdslx.nil? || tdslx.empty?
            trans = XML::Smart::open_unprotected(tdslx)
            XML::Smart::string(dslx).transform_with(trans).to_s
          when 'none'
            nil
          else # copy, or instances from before dslx backtransformation
            xml
        end
      end #}}}

      def self::with_direction(dslx,dir) #{{{
        # only for the transformation service, the direction is not part of the stored dslx
        return dslx unless %w{td lr}.include?(dir)
        doc = XML::Smart::string(dslx)
        doc.root.attributes['dir'] = dir
        doc.to_s
      end #}}}

      def self::backtransform_async(id,opts,dslx,tdslx,tdslxtype) #{{{
        change_uuid = Digest::SHA1.hexdigest(dslx)
        Thread.new do
          CPEE::Persistence::wait(opts) # attributes might have been set just before, e.g. by a testset
          attrs = CPEE::Persistence::extract_list(id,opts,'attributes').to_h
          begin
            description = PutDescription::backtransform(dslx,PutDescription::with_direction(dslx,attrs['theme_direction']),tdslx,tdslxtype)
            # when the direction changed in the meantime, direction_changed brings the right one
            unless description.nil? || attrs['theme_direction'] != CPEE::Persistence::extract_item(id,opts,'attributes/theme_direction')
              CPEE::Message::send(:event,'description/sync',File.join(opts[:url],'/'),id,attrs['uuid'],attrs['info'],{ :change_uuid => change_uuid, :description => description, :attributes => attrs },opts[:redis])
            end
          rescue => e # description stays as it is
            puts e.message
            puts e.backtrace
            CPEE::Message::send(:event,'description/error',File.join(opts[:url],'/'),id,attrs['uuid'],attrs['info'],{ :message => 'backtransformation failed: ' + e.message, :change_uuid => change_uuid, :attributes => attrs },opts[:redis])
          end
        end
      end #}}}

      def self::set(id,opts,xml,copy=false)
        dslx, dsl, de, ep = if copy
          PutDescription::transform(
            xml,
            '',
            'copy',
            '',
            'none',
            '',
            'none',
            CPEE::Persistence::extract_item(id,opts,'executionhandler'),
            id,
            opts
          )
        else
          PutDescription::transform(
            xml,
            CPEE::Persistence::extract_item(id,opts,'transformation/description'),
            CPEE::Persistence::extract_item(id,opts,'transformation/description/@type'),
            CPEE::Persistence::extract_item(id,opts,'transformation/dataelements'),
            CPEE::Persistence::extract_item(id,opts,'transformation/dataelements/@type'),
            CPEE::Persistence::extract_item(id,opts,'transformation/endpoints'),
            CPEE::Persistence::extract_item(id,opts,'transformation/endpoints/@type'),
            CPEE::Persistence::extract_item(id,opts,'executionhandler'),
            id,
            opts
          )
        end
        tdslx = CPEE::Persistence::extract_item(id,opts,'transformation/dslx')
        tdslxtype = PutTransformation::stored_dslx(id,opts)[0]
        description = if copy && tdslxtype == 'rest'
          nil # slow (e.g. bpmn layout), done after storing, see backtransform_async
        elsif copy
          begin
            PutDescription::backtransform(xml,dslx,tdslx,tdslxtype)
          rescue => e # dslx is stored anyway, description stays as it is
            puts e.message
            puts e.backtrace
            nil
          end
        else
          xml
        end
        description ||= CPEE::Persistence::extract_item(id,opts,'description') || ''
        attrs = CPEE::Persistence::extract_list(id,opts,'attributes').to_h
        dos = CPEE::Persistence::extract_list(id,opts,'documents').to_h
        change_uuid = Digest::SHA1.hexdigest(dslx)
        CPEE::Persistence::set_item(id,opts,'description',
          :description => description,
          :dslx => dslx,
          :change_uuid => change_uuid,
          :change_pending => copy && tdslxtype == 'rest', # description follows with description/sync
          :dsl => dsl,
          :dataelements => CPEE::Persistence::extract_list(id,opts,'dataelements').to_h,
          :documents => dos,
          :endpoints => CPEE::Persistence::extract_list(id,opts,'endpoints').to_h,
          :attributes => attrs
        )
        PutDescription::backtransform_async(id,opts,dslx,tdslx,tdslxtype) if copy && tdslxtype == 'rest'
        PatchItems::set_hash('dataelements',id,opts,de) unless de.empty?
        PatchItems::set_hash('endpoints',id,opts,ep) unless ep.empty?
      end

      def self::validate(xml,opts) # dslx against t_dslx.rng, returns the errors
        errors = []
        begin
          XML::Smart::string(xml).validate_against(XML::Smart::open_unprotected(opts[:dslx_rng])) { |e| errors << e.message.strip }
        rescue => e # not even well-formed
          errors << e.message.strip
        end
        errors
      end

      def response
        id = @a[0]
        opts = @a[1]
        copy = @a[2]
        if opts[:statemachine].readonly? id
          @status = 423
        elsif opts[:statemachine].final? id
          @status = 410
        else
          # force-encoding because johannes managed to sneak in ascii special characters. why the browser is not sanitizing it is beyond me.
          xml = @p[0].value.read.force_encoding('UTF-8')
          errors = copy ? PutDescription::validate(xml,opts) : [] # copy: dslx, a description can be any model type
          if errors.any?
            attrs = CPEE::Persistence::extract_list(id,opts,'attributes').to_h
            CPEE::Message::send(:event,'description/error',File.join(opts[:url],'/'),id,attrs['uuid'],attrs['info'],{ :message => errors.join("\n"), :errors => errors, :attributes => attrs },opts[:redis])
            @status = 422
            return Riddl::Parameter::Complex.new('error','text/plain',errors.join("\n"))
          end
          begin
            PutDescription::set(id,opts,xml,copy)
          rescue => e
            puts e.message
            puts e.backtrace
            @status = 400
          end
        end
        nil
      end
    end #}}}

    class GetTransformation < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        doc = XML::Smart::open_unprotected(opts[:properties_empty])
        doc.register_namespace 'p', 'http://cpee.org/ns/properties/2.0'
        des = doc.find('/p:properties/p:transformation').first
        des.find('p:description').first.text = CPEE::Persistence::extract_item(id,opts,'transformation/description')
        des.find('p:dataelements').first.text = CPEE::Persistence::extract_item(id,opts,'transformation/dataelements')
        des.find('p:endpoints').first.text = CPEE::Persistence::extract_item(id,opts,'transformation/endpoints')
        des.find('p:description/@type').first.text = CPEE::Persistence::extract_item(id,opts,'transformation/description/@type')
        des.find('p:dataelements/@type').first.text = CPEE::Persistence::extract_item(id,opts,'transformation/dataelements/@type')
        des.find('p:endpoints/@type').first.text = CPEE::Persistence::extract_item(id,opts,'transformation/endpoints/@type')
        des.find('p:dslx').first.text = CPEE::Persistence::extract_item(id,opts,'transformation/dslx') || ''
        ttype, text = PutTransformation::stored_dslx(id,opts)
        des.find('p:dslx/@type').first.text = ttype
        des.find('p:dslx').first.attributes['extension'] = text
        Riddl::Parameter::Complex.new('status','text/xml',des.to_doc.to_s)
      end
    end #}}}
    class PutTransformation < Riddl::Implementation #{{{
      def self::stored_dslx(id,opts)
        ttype = CPEE::Persistence::extract_item(id,opts,'transformation/dslx/@type')
        text = CPEE::Persistence::extract_item(id,opts,'transformation/dslx/@extension')
        fallback = ttype.nil? && CPEE::Persistence::extract_item(id,opts,'transformation/description/@type') == 'copy'
        [ttype || (fallback ? 'copy' : 'none'), text || (fallback ? 'xml' : 'txt')]
      end
      def self::set(id,opts,xml,backtrans=true)
        doc = XML::Smart::string(xml)
        doc.register_namespace 'p', 'http://cpee.org/ns/properties/2.0'
        tdslx = doc.find('string(/p:transformation/p:dslx)')
        type = Proc.new { |item| (t = doc.find("string(/p:transformation/p:#{item}/@type)")).empty? ? 'none' : t }
        fallback = doc.find('string(/p:transformation/p:dslx/@type)').empty? && type.call('description') == 'copy'
        tdslxtype = fallback ? 'copy' : type.call('dslx')
        tdslxext = (t = doc.find('string(/p:transformation/p:dslx/@extension)')).empty? ? (fallback ? 'xml' : 'txt') : t
        changed = tdslx != (CPEE::Persistence::extract_item(id,opts,'transformation/dslx') || '') ||
                  tdslxtype != PutTransformation::stored_dslx(id,opts)[0]
        dslx = CPEE::Persistence::extract_item(id,opts,'dslx')
        dslx = nil if dslx&.empty?
        CPEE::Persistence::set_item(id,opts,'transformation',
          :description => doc.find('string(/p:transformation/p:description)'),
          :description_type => type.call('description'),
          :dataelements =>doc.find('string(/p:transformation/p:dataelements)'),
          :dataelements_type => type.call('dataelements'),
          :endpoints =>doc.find('string(/p:transformation/p:endpoints)'),
          :endpoints_type => type.call('endpoints'),
          :dslx => tdslx,
          :dslx_type => tdslxtype,
          :dslx_extension => tdslxext,
          :change_uuid => dslx ? Digest::SHA1.hexdigest(dslx) : nil,
          :change_pending => backtrans && changed && tdslxtype == 'rest' && !dslx.nil? # description follows with description/sync
        )
        PutTransformation::backtransform(id,opts,tdslx,tdslxtype) if backtrans && changed
      end
      def self::direction_changed(id,opts)
        CPEE::Persistence::wait(opts) # the dslx might have been set just before
        tdslxtype, tdslxext = PutTransformation::stored_dslx(id,opts)
        item = Proc.new { |i| CPEE::Persistence::extract_item(id,opts,i).to_s }
        return if tdslxtype != 'rest' || item.call('transformation/dslx').empty? || item.call('dslx').empty?
        # same transformation, but tells everybody that the description is outdated until description/sync
        CPEE::Persistence::set_item(id,opts,'transformation',
          :description => item.call('transformation/description'),
          :description_type => item.call('transformation/description/@type'),
          :dataelements => item.call('transformation/dataelements'),
          :dataelements_type => item.call('transformation/dataelements/@type'),
          :endpoints => item.call('transformation/endpoints'),
          :endpoints_type => item.call('transformation/endpoints/@type'),
          :dslx => item.call('transformation/dslx'),
          :dslx_type => tdslxtype,
          :dslx_extension => tdslxext,
          :change_uuid => Digest::SHA1.hexdigest(item.call('dslx')),
          :change_pending => true
        )
        PutTransformation::backtransform(id,opts,item.call('transformation/dslx'),tdslxtype)
      end
      def self::backtransform(id,opts,tdslx,tdslxtype)
        # the description has to follow the new transformation. the new values are passed
        # directly, as redis is only updated asynchronously by persist.rb
        dslx = CPEE::Persistence::extract_item(id,opts,'dslx')
        return if dslx.nil? || dslx.empty?
        return PutDescription::backtransform_async(id,opts,dslx,tdslx,tdslxtype) if tdslxtype == 'rest'
        description = begin
          PutDescription::backtransform(dslx,dslx,tdslx,tdslxtype)
        rescue => e # description stays as it is
          puts e.message
          puts e.backtrace
          nil
        end
        return if description.nil?
        CPEE::Persistence::set_item(id,opts,'description',
          :description => description,
          :dslx => dslx,
          :change_uuid => Digest::SHA1.hexdigest(dslx),
          :dsl => CPEE::Persistence::extract_item(id,opts,'dsl'),
          :dataelements => CPEE::Persistence::extract_list(id,opts,'dataelements').to_h,
          :documents => CPEE::Persistence::extract_list(id,opts,'documents').to_h,
          :endpoints => CPEE::Persistence::extract_list(id,opts,'endpoints').to_h,
          :attributes => CPEE::Persistence::extract_list(id,opts,'attributes').to_h
        )
      end
      def response
        id = @a[0]
        opts = @a[1]
        if opts[:statemachine].readonly? id
          @status = 423
        elsif opts[:statemachine].final? id
          @status = 410
        else
          PutTransformation::set(id,opts,@p[0].value.read)
        end
        nil
      end
    end #}}}

  end
end
