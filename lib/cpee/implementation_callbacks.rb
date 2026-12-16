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
require 'charlock_holmes'
require_relative 'fail'

module CPEE
  module Callbacks

    def self::implementation(id,opts)
      Proc.new do
        if CPEE::Persistence::exists?(id,opts)
          run CPEE::Callbacks::Callbacks, id, opts if get
          on resource do
            run CPEE::Callbacks::GetCallback, id, opts if get
            run CPEE::Callbacks::DelCallback, id, opts if delete
            run CPEE::Callbacks::ExCallback, id, opts if put
          end
        else
          run CPEE::FAIL
        end
      end
    end

    # not registered now, but will be again (same key) when the instance continues
    def self::suspended?(id,opts,callback) #{{{
      CPEE::Persistence::extract_set(id,opts,'positions').any? do |pos,detail|
        detail == 'at' && CPEE::Persistence::extract_item(id,opts,"positions/#{pos}/@passthrough") == callback
      end
    end #}}}

    class Callbacks < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        Riddl::Parameter::Complex.new("callbacks","text/xml") do
          ret = XML::Smart::string <<-END
            <callbacks/>
          END
          CPEE::Persistence::extract_set(id,opts,'callbacks').each do |de|
            ret.root.add('callback', de[1], :id => de[0])
          end
          ret.to_s
        end
      end
    end # }}}

    class GetCallback < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        callback = @r[-1]

        if opts[:statemachine].final? id
          @status = 410
        elsif CPEE::Persistence::is_member?(id,opts,'callbacks',callback)
          res = {}
          res[:uuid]     = CPEE::Persistence::extract_item(id,opts,"callbacks/#{callback}/uuid")
          res[:type]     = CPEE::Persistence::extract_item(id,opts,"callbacks/#{callback}/type")
          res[:position] = CPEE::Persistence::extract_item(id,opts,"callbacks/#{callback}/position")
          res[:label]    = CPEE::Persistence::extract_item(id,opts,"callbacks/#{callback}/label")
          if sub = CPEE::Persistence::extract_item(id,opts,"callbacks/#{callback}/subscription")
            res[:subscription] = sub
          end

          Riddl::Parameter::Complex.new("callback","application/json",JSON.generate(res))
        else
          @status = CPEE::Callbacks::suspended?(id,opts,callback) ? 503 : 404
        end
      end
    end #}}}

    class DelCallback < Riddl::Implementation #{{{
      def response
        id = @a[0]
        opts = @a[1]
        callback = @r[-1]

        if opts[:statemachine].final? id
          @status = 410
        else
          if CPEE::Persistence::extract_item(id,opts,"callbacks/#{callback}/type") == 'callback'
            CPEE::Message::send(
              :'callback-end',
              callback,
              opts[:url],
              id,
              {},
              {},
              {},
              opts[:redis]
            )
          elsif CPEE::Persistence::extract_item(id,opts,"callbacks/#{callback}/type") == 'vote'
            CPEE::Message::send(
              :'vote-response',
              callback,
              opts[:url],
              id,
              {},
              {},
              'true',
              opts[:redis],
              0
            )
          else
            @status = CPEE::Callbacks::suspended?(id,opts,callback) ? 503 : 404
          end
        end
        nil
      end
    end #}}}

    class ExCallback < Riddl::Implementation #{{{
      def cleanup_encoding(val)
        enc = CharlockHolmes::EncodingDetector.detect(val)
        if enc[:type] == :text && enc[:confidence] > 40
          val.force_encoding(enc[:ruby_encoding])
        end
        val
      end
      def response
        id = @a[0]
        opts = @a[1]
        callback = @r[-1]

        if opts[:statemachine].final? id
          @status = 410
        else
          if CPEE::Persistence::extract_item(id,opts,"callbacks/#{callback}/alive") == 'true' && !CPEE::alive?(opts[:redis],id)
            @status = 503
          elsif CPEE::Persistence::extract_item(id,opts,"callbacks/#{callback}/type") == 'callback'
            ret = {}
            ret['values'] = @p.map{ |e|
              # bei complex wenn kleiner 500KiB statt e.value.path e.value.read
              # bei complex wenn groesser 500KiB das file ueber nginx in einem verzeichnis verfuegbar machen, mimetype auf cpee/externallink
              #   aendert, link auf den server in den content. Der eval macht das dann direkt.
              # Alt: [e.name, e.class == Riddl::Parameter::Simple ? [:simple,e.value] : [:complex,e.mimetype,e.value.path] ]
              [
                e.name,
                if e.class == Riddl::Parameter::Simple
                  [:simple,e.value]
                elsif e.class == Riddl::Parameter::Complex && e.value.size <= 512000
                  [:complex,e.mimetype,cleanup_encoding(e.value.read)]
                else
                  # [:complex,'cpee-external-' + e.mimetype,cleanup_encoding(e.value.read)]
                  [:complex, e.mimetype,cleanup_encoding(e.value.read)]
                end
              ]
            }
            ret['headers'] =  @h

            CPEE::Message::send(
              :'callback-response',
              callback,
              opts[:url],
              id,
              {},
              {},
              ret,
              opts[:redis]
            )
          elsif CPEE::Persistence::extract_item(id,opts,"callbacks/#{callback}/type") == 'vote'
            if @p.length == 1 && (@p[0].name == 'continue' || (@p[0].name == '' && @p[0].class == Riddl::Parameter::Complex))
              CPEE::Message::send(
                :'vote-response',
                callback,
                opts[:url],
                id,
                {},
                {},
                @p[0].class == Riddl::Parameter::Simple ? @p[0].value : @p[0].value.read,
                opts[:redis],
                0
              )
            else
              @status = 400
            end
          else
            @status = CPEE::Callbacks::suspended?(id,opts,callback) ? 503 : 404
          end
        end
        nil
      end
    end #}}}

  end
end
