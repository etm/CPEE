var es;
var es_reconnect;
var suspended_redrawing = false;
var skip_location = false;
var myid = ([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
var paths = '#dat_details input, #dat_details textarea, #dat_details select, #dat_details button, #dat_details [contenteditable], #dat_dataelements input, #dat_dataelements textarea, #dat_dataelements select, #dat_dataelements button, #dat_dataelements [contenteditable], #dat_endpoints input, #dat_endpoints textarea, #dat_endpoints select, #dat_endpoints button, #dat_endpoints [contenteditable], #dat_attributes input, #dat_attributes textarea, #dat_attributes select, #dat_attributes button, #dat_attributes [contenteditable]';
var loading = false;
var subscription;
var subscription_state = 'less';
var graph_changed = new Event("graph:changed", {"bubbles":true, "cancelable":false});
var graph_theme = null;
var graph_position = null;
var graph_highlight = null;
var graph_highlight_tasks = []
var graph_highlight_color = null;
var model_loaded = new Event("model:loaded", {"bubbles":true, "cancelable":false});
var save = {};
    save['endpoints'] = undefined;
    save['dataelements'] = undefined;
    save['documents'] = undefined;
    save['attributes'] = undefined;
    save['attributes_raw'] = {};
var node_state = {};
var tracking_memory = 10000; // ms finished uuids are remembered, to drop late events
var debug = false;

var cpee= {
  'instance': undefined,
  'base': undefined,
  'attributes': {},
  'url': undefined
}

function global_init() {
  suspended_redrawing = false;
  loading = false;
  subscription = undefined;
  subscription_state = 'less';
  save['state_seq'] = undefined;
  save['dataelements_seq'] = {};
  save['events_held'] = undefined;
  save['state']= undefined;
  save['dsl'] = undefined;
  save['change_uuid'] = undefined; // of the last description/change
  save['description'] = undefined; // description that belongs to change_uuid, undefined means get it from the server
  save['transformation'] = undefined; // types of description, dataelements, endpoints, dslx transformation
  save['activity_red_states'] = {}
  save['graph'] = undefined;
  save['graph_theme'] = undefined;
  save['graph_adaptor'] = undefined;
  save['endpoints_cache'] = {};
  save['endpoints_list'] = {};
  save['details'] = undefined;
  save['details_target'] = {};
  save['instance_pos'] = [];
  save['instance_pos_anon'] = {};
  save['position_states'] = {};
  save['modifiers'] = {};
  save['modifiers_active'] = {};
  save['modifiers_additional'] = {};
  save['resources'] = undefined;
  node_state = {};
}

global_init();

var sub_more = 'topic'  + '=' + 'activity' + '&' +// {{{
               'events' + '=' + 'calling,status,manipulating,failed,done' + '&' +
               'topic'  + '=' + 'activity' + '&' +
               'votes'  + '=' + 'syncing_after' + '&' +
               'topic'  + '=' + 'description' + '&' +
               'events' + '=' + 'change,error,sync' + '&' +
               'topic'  + '=' + 'position' + '&' +
               'events' + '=' + 'change' + '&' +
               'topic'  + '=' + 'state' + '&' +
               'events' + '=' + 'change' + '&' +
               'topic'  + '=' + 'dataelements' + '&' +
               'events' + '=' + 'change' + '&' +
               'topic'  + '=' + 'documents' + '&' +
               'events' + '=' + 'change' + '&' +
               'topic'  + '=' + 'endpoints' + '&' +
               'events' + '=' + 'change' + '&' +
               'topic'  + '=' + 'attributes' + '&' +
               'events' + '=' + 'change' + '&' +
               'topic'  + '=' + 'task' + '&' +
               'events' + '=' + 'instantiation' + '&' +
               'topic'  + '=' + 'transformation' + '&' +
               'events' + '=' + 'change' + '&' +
               'topic'  + '=' + 'executionhandler' + '&' +
               'events' + '=' + 'error,change' + '&' +
               'topic'  + '=' + 'handlers' + '&' +
               'events' + '=' + 'change';// }}}
var sub_less = 'topic'  + '=' + 'activity' + '&' +// {{{
               'events' + '=' + 'calling,status,manipulating,failed,done' + '&' +
               'topic'  + '=' + 'position' + '&' +
               'events' + '=' + 'change' + '&' +
               'topic'  + '=' + 'description' + '&' +
               'events' + '=' + 'change,error,sync' + '&' +
               'topic'  + '=' + 'state' + '&' +
               'events' + '=' + 'change' + '&' +
               'topic'  + '=' + 'dataelements' + '&' +
               'events' + '=' + 'change' + '&' +
               'topic'  + '=' + 'documents' + '&' +
               'events' + '=' + 'change' + '&' +
               'topic'  + '=' + 'endpoints' + '&' +
               'events' + '=' + 'change' + '&' +
               'topic'  + '=' + 'attributes' + '&' +
               'events' + '=' + 'change' + '&' +
               'topic'  + '=' + 'task' + '&' +
               'events' + '=' + 'instantiation' + '&' +
               'topic'  + '=' + 'transformation' + '&' +
               'events' + '=' + 'change' + '&' +
               'topic'  + '=' + 'executionhandler' + '&' +
               'events' + '=' + 'error,change' + '&' +
               'topic'  + '=' + 'handlers' + '&' +
               'events' + '=' + 'change';// }}}

function sanitize_url(url) { //{{{
  var lastChar = url.substr(url.length - 1)
  if (lastChar != '/') {
    url = (url + '/');
  }
  return url;
}
 //}}}
function translate_endpoint(ep) { //{{{
  return ep.replace(/\{[^\/\}]+\}/g,'*');
} //}}}
function get_resource(base, key, loc, cache) { //{{{
  cache[key] = {};
  let deferreds = [new $.Deferred(), new $.Deferred(), new $.Deferred()];
  $.ajax({
    url: base + 'endpoints/' + encodeURIComponent(translate_endpoint(loc)) + "/symbol.svg",
    success: function(res) {
      cache[key]['symbol'] = res;
      deferreds[0].resolve(true);
    },
    error: deferreds[0].resolve
  })
  $.ajax({
    url: base + 'endpoints/' + encodeURIComponent(translate_endpoint(loc)) + "/schema.rng",
    success: function(res) {
      cache[key]['schema'] = res;
      deferreds[1].resolve(true);
    },
    error: deferreds[1].resolve
  })
  $.ajax({
    url: base + 'endpoints/' + encodeURIComponent(translate_endpoint(loc)) + "/properties.json",
    success: function(res) {
      cache[key]['properties'] = res;
      deferreds[2].resolve(true);
    },
    error: deferreds[2].resolve
  })
  return deferreds;
} //}}}

function cockpit() { //{{{
  $("button[name=base]").click(function(){ create_instance($("input[name=base-url]").val(),null,false,false); });
  $("button[name=instance]").click(function(){ uidash_activate_tab("#tabinstance"); monitor_instance($("input[name=instance-url]").val(),$("input[name=res-url]").val(),false,false); });
  $("button[name=loadtestset]").click(function(e){new CustomMenu(e).menu($('#templates'),function(){ load_testset(false) } ); });
  $("button[name=loadtestsetfile]").click(load_testsetfile);
  $("button[name=loadmodelfile]").click(load_modelfile);
  $("button[name=savetestsetfile]").click(function(){ save_testsetfile(); });
  $("button[name=savemodelfile]").click(function(){ save_modelfile(); });
  $("button[name=savesvgfile]").click(function(){ save_svgfile(); });
  $("button[name=state_start]").click(function(){ $(this).parent().find('button').attr("disabled","disabled");start_instance(); });
  $("button[name=state_stop]").click(function(){ $(this).parent().find('button').attr("disabled","disabled");stop_instance(); });
  $("button[name=state_abandon]").click(function(){ aba_instance(); });
  $("input[name=votecontinue]").click(check_subscription);
  $("input[name=testsetfile]").change(load_testsetfile_after);
  $("input[name=modelfile]").change(load_modelfile_after);
  $("#modifiers").on('change','div.select select',function(e){ modifiers_update(e); });
  $("#modelling").click(function(e){
    $('#graphgrid .selected').removeClass('selected');
    save['graph_adaptor'].illustrator.get_elements().removeClass('marked');
    localStorage.removeItem('marked');
    localStorage.removeItem('marked_from');
    details_leave(true);
    $('#dat_details').empty();
    e.stopImmediatePropagation();
  });
  document.addEventListener('uidash:activate_tab', function (e) {
    if (e.detail.active == 'details') {
      if (save['graph_adaptor']) {
        var svgid = manifestation.selected();
        var marks = manifestation.marked();
        save['graph_adaptor'].redraw();
        let vtarget = manifestation.adaptor.illustrator.get_node_by_svg_id(svgid);
        if (vtarget.length > 0) { vtarget.parents('g.element[element-id]').addClass('selected'); }
        format_instance_pos();
        marks.forEach((svgid) => {
          let vtarget = manifestation.adaptor.illustrator.get_node_by_svg_id(svgid);
          if (vtarget.length > 0) { vtarget.parents('g.element[element-id]').addClass('marked'); }
        });
      }
    }
  });

  $.ajax({
    url: $('body').attr('current-templates'),
    dataType: 'json',
    success: function(res){
      $(res).each(function(){
        if (this.type == 'file') {
          $('#templates').append($("<div class='menuitem'></div>").text(this.name.replace(/\.xml/,'')));
        }
      });
    },
    error: function() {
      $("button[name=loadtestset]").attr('disabled','disabled');
    },
    complete: function() {
      var q = $.query_params();
      if (q.theme) { graph_theme = q.theme; }
      if (q.position) { graph_position = q.position == 'false' ? 'false' : 'true'; }
      if (q.highlight) {
        graph_highlight = q.highlight.match(/((a\d+,)+)([a-z0-9]{6,8})$/);
        if (graph_highlight.length > 0) {
          graph_highlight_color = graph_highlight[3];
          graph_highlight_tasks = graph_highlight[1].split(',');
          graph_highlight_tasks.pop();
          graph_highlight = graph_highlight[0];
        }
      }
      if ('debug' in q) { debug = true; }
      if (q.monitor && q.load) {
        if (q.load.match(/https?:\/\//)) {
          $('body').attr('load-testset',q.load);
        } else {
          $("#templates div.menuitem").each(function(k,v){
            if ($(v).text() == q.load) { $(v).attr('data-selected','selected'); }
          });
        }
        uidash_activate_tab("#tabexecution");
        monitor_instance(q.monitor,$("body").attr('current-resources'),true,false);
      } else if (q.load) {
        if (q.load.match(/https?:\/\//)) {
          $('body').attr('load-testset',q.load);
        } else {
          $("#templates div.menuitem").each(function(k,v){
            if ($(v).text() == q.load) { $(v).attr('data-selected','selected'); }
          });
        }
        uidash_activate_tab("#tabexecution");
        create_instance($("body").attr('current-base'),q.load,true,false);
      } else if (q.instantiate) {
        if (q.instantiate.match(/https?:\/\//)) {
          uidash_activate_tab("#tabexecution");
          create_instance_from($("body").attr('current-base'),q.instantiate,false);
        } else {
          cockpit_dialogue('instantiate-url', '#tabnew');
        }
      } else if (q.new || q.new == "") {
        uidash_activate_tab("#tabinstance");
        create_instance($("body").attr('current-base'),"Plain Instance",false,false);
      } else if (q.monitor) {
        uidash_activate_tab("#tabinstance");
        monitor_instance(q.monitor,$("body").attr('current-resources'),false,false);
      } else if (q.exec) {
        if (q.exec.match(/https?:\/\//)) {
          $('body').attr('load-testset',q.load);
        } else {
          $("#templates div.menuitem").each(function(k,v){
            if ($(v).text() == q.exec) { $(v).attr('data-selected','selected'); }
          });
        }
        uidash_activate_tab("#tabexecution");
        create_instance($("body").attr('current-base'),q.exec,true,true);
      }
      if (q.min || q.min == "") {
        uidash_toggle_vis_tab($('#instance'));
      }
      if (q.dea || q.dea == "") {
        uidash_toggle_vis_tab($('#instance'));
      }
    }
  });
} //}}}

function check_subscription() { // {{{
  var url = $('body').attr('current-instance');
  var num = 0;
  if ($("input[name=votecontinue]").is(':checked')) num += 1;
  if (num > 0 && subscription_state == 'less') {
    $.ajax({
      type: "PUT",
      url: url + "/notifications/subscriptions/" + subscription + '/',
      data: sub_more
    });
    subscription_state = 'more';
  }
  if (num == 0 && subscription_state == 'more') {
    $.ajax({
      type: "PUT",
      url: url + "/notifications/subscriptions/" + subscription + '/',
      data: sub_less
    });
    subscription_state = 'less';
  }
}// }}}

function create_instance_from(base,url,exec) {// {{{
  $.get({
    url: url,
    dataType: "text",
    success: function(res) {
      $.ajax({
        type: "POST",
        url: base,
        contentType: 'application/xml',
        dataType: "text",
        headers: { 'CONTENT-ID': 'xml' },
        data: res,
        success: function(res){
          var iu = (base + "//" + res + "/").replace(/\/+/g,"/").replace(/:\//,"://");
          monitor_instance(iu,$("body").attr('current-resources'),false,exec);
        },
        error: function(a,b,c) {
          uidash_activate_tab("#tabnew");
          cockpit_dialogue('no-cpee', 'button[name=base]');
        }
      });
    }
  });
}// }}}
function create_instance(base,name,load,exec) {// {{{
  if (name && name.match(/\S/)) {
    create_instance_exec(base,name,name,load,exec);
    return;
  }
  let dlg = cockpit_dialogue('instance-info', 'button[name=base]');
  let inp = dlg.find('input[name=info]');
  let but = dlg.find('button');
  let submit = function() {
    if (!inp.val().match(/\S/)) {
      inp.trigger('focus');
      return;
    }
    uidash_dialogue_close(dlg);
    create_instance_exec(base,name,inp.val(),load,exec);
  };
  inp.val('').trigger('focus');
  but.off('click.instanceinfo').on('click.instanceinfo', submit);
  inp.off('keydown.instanceinfo').on('keydown.instanceinfo', function(e) {
    if (e.key == 'Enter') { submit(); }
  });
}// }}}
function create_instance_exec(base,name,info,load,exec) {// {{{
  $.ajax({
    type: "POST",
    url: base,
    dataType: "text",
    data: "info=" + info,
    success: function(res){
      var iu = (base + "//" + res + "/").replace(/\/+/g,"/").replace(/:\//,"://");
      if (name) {
        monitor_instance(iu,$("body").attr('current-resources'),load,exec);
      } else {
        $("input[name=instance-url]").val(iu);
        uidash_activate_tab("#tabinstance");
        monitor_instance(iu,$("input[name=res-url]").val(),false,false);
      }
    },
    error: function(a,b,c) {
      uidash_activate_tab("#tabnew");
      cockpit_dialogue('no-cpee', 'button[name=base]');
    }
  });
}// }}}

function subscribe(url,retry,success) { //{{{
  es_reconnect = undefined;
  if ($('body').attr('current-instance') != url) { return; } // instance switched while waiting for reconnect
  $.ajax({
    type: "POST",
    url: url + "/notifications/subscriptions/",
    data: subscription_state == 'more' ? sub_more : sub_less,
    success: function(res){
      subscription = res;
      append_to_log("monitoring", "id", subscription);
      sse(); // also (re)loads everything, so a reconnect catches up on what was missed
      if (success) { success(); }
    },
    error: function(xhr) {
      if (retry && (xhr.status == 0 || xhr.status >= 500)) {
        append_to_log("monitoring", "closed", "server not reachable, reconnecting in 5 seconds.");
        es_reconnect = setTimeout(() => subscribe(url,true), 5000);
      } else {
        subscription = undefined;
        append_to_log("monitoring", "closed", "For Good.");
        sse();
      }
    }
  });
} //}}}
async function sse() { //{{{
  var url = $('body').attr('current-instance');
  save['state_seq'] = undefined;
  save['dataelements_seq'] = {};
  save['events_held'] = [];
  if (subscription) {
    es = new EventSource(url + "/notifications/subscriptions/" + subscription + "/sse/");
    es.onopen = function() {
      append_to_log("monitoring", "opened", "nice.");
    };
    es.onmessage = async function(e) {
      let data = JSON.parse(e.data);
      if (data['type'] == 'event') {
        switch(data['topic']) {
          case 'dataelements':
            monitor_instance_values("dataelements",dataelements_newer(data.content.values,data.seq));
            break;
          case 'documents':
            monitor_instance_values("documents",data.content.values);
            break;
          case 'description':
            if (data['name'] == 'sync') {
              if (data.content.change_uuid == save['change_uuid']) {
                save['description'] = data.content.description;
                savemodel_enable(true);
              }
              break;
            }
            if (data['name'] == 'change') {
              save['change_uuid'] = data.content.change_uuid;
              save['description'] = data.content.change_pending ? undefined : data.content.description;
              savemodel_enable(data.content.change_pending != true);
            } else if (data['name'] == 'error' && data.content.change_uuid && data.content.change_uuid == save['change_uuid']) {
              savemodel_enable(true);
            }
            monitor_instance_dsl();
            monitor_graph_change(false);
            document.dispatchEvent(graph_changed);
            break;
          case 'transformation':
            model_buttons_update({
              description: data.content.description_type,
              dataelements: data.content.dataelements_type,
              endpoints: data.content.endpoints_type,
              dslx: data.content.dslx_type,
              extension: data.content.dslx_extension
            });
            if (data.content.change_pending) { // the description for the new model type follows with description/sync
              save['change_uuid'] = data.content.change_uuid;
              save['description'] = undefined;
              savemodel_enable(false);
            } else {
              savemodel_enable(true);
            }
            break;
          case 'endpoints':
            monitor_instance_values("endpoints");
            break;
          case 'attributes':
            if (save['resources'] !=  data.content.values.resource) {
              await monitor_instance_values("attributes");
              monitor_instance_values("endpoints");
            } else {
              monitor_instance_values("attributes");
            }
            if (typeof data.content.values.theme !== "undefined" && save['graph_theme'] != data.content.values.theme) {
              monitor_graph_change(true);
            }
            break;
          case 'task':
            if ($('#trackcolumn').length > 0) {
              $('#trackcolumn').append($('<iframe src="track.html?monitor=' + data.content.received['CPEE-INSTANCE-URL'].replace(/\/*$/,'/') + '"></iframe>'));
              $('#graphcolumn').addClass('resize');
            }
            break;
          case 'state':
            if (data.seq < save['state_seq']) { break; }
            save['state_seq'] = data.seq;
            monitor_instance_state_change(data['content']['state']);
            events_hold(() => track_state_change(data['content']['state']));
            break;
          case 'position':
            events_hold(() => monitor_instance_pos_change(data['content']));
            break;
          case 'activity':
            events_hold(() => monitor_instance_running(data['content'],data['name']));
            break;
        }
      }
      if (data['type'] == 'vote') {
        events_hold(() => monitor_instance_vote_add(data['content']));
      }
      append_to_log(data['type'], data['topic'] + '/' + data['name'], JSON.stringify(data['content']));
    };
    es.onerror = function() {
      // the server deletes the subscription when the connection closes, so the
      // native EventSource retry can never succeed. resubscribe instead.
      this.close();
      if (save['state'] == 'finished' || save['state'] == 'abandoned') {
        append_to_log("monitoring", "closed", "instance " + save['state'] + ".");
        return;
      }
      append_to_log("monitoring", "closed", "connection lost, reconnecting in 5 seconds.");
      es_reconnect = setTimeout(() => subscribe(url,true), 5000);
    };
  }
  await monitor_instance_values("endpoints",undefined,true); // we cant render before we know specialized endpoint symbols
  await monitor_instance_values("attributes",undefined,true); // attributes first, to catch the <resources> attribute which overrides current-resources
  monitor_instance_values("documents",undefined,true);
  monitor_instance_values("dataelements",undefined,true);
  monitor_instance_dsl();
  monitor_graph_change(false);
  monitor_instance_state().always(() => monitor_instance_pos());
} //}}}

function monitor_instance(cin,rep,load,exec) {// {{{
  if (es) { es.close(); }
  clearTimeout(es_reconnect);
  global_init();
  format_visual_clear();
  format_visual_vote_clear();

  $("body").attr('current-instance',sanitize_url(cin));
  $("body").attr('current-resources',sanitize_url(rep));

  url = $("body").attr('current-instance');

  cpee.url = $("body").attr('current-instance');
  cpee.base = $("body").attr('current-base');
  cpee.instance = url.match(/(\d+)\/?$/)[1];

  $("input[name=instance-url]").val($("body").attr('current-instance'));
  $("input[name=res-url]").val($("body").attr('current-resources'));

  $('#parameters ui-content ui-area > button, ui-tabbed.parameters ui-content ui-area > button').attr('disabled','disabled');
  details_leave(false);
  $('#dat_details').empty();

  $('#modifiers > div').remove();

  $.ajax({
    type: "GET",
    url: url,
    success: function(res){
      $("ui-tabbed.hidden, ui-rest.hidden").removeClass("hidden");
      $("ui-resizehandle.hidden").removeClass("hidden");
      $("ui-tabbed ui-tab.hidden, ui-rest ui-tab.hidden").removeClass("hidden");

      // Change url to return to current instance when reloading
      $("#current-instance").show();
      $("#current-instance").text(url.match(/(\d+)\/?$/)[1]);
      $("#current-instance").attr('href',url);
      $("#current-instance-properties").show();
      $("#current-instance-properties").attr('href',url + 'properties/');
      $("#current-instance-subscriptions").show();
      $("#current-instance-subscriptions").attr('href',url + 'notifications/subscriptions/');
      $("#current-instance-callbacks").show();
      $("#current-instance-callbacks").attr('href',url + 'callbacks/');
      $("#current-monitor").show();
      $("#current-monitor").attr('href','edit.html?monitor=' + url);
      $("#current-graph").show();
      $("#current-graph").attr('href','graph.html?monitor=' + url);
      $("#current-track").show();
      $("#current-track").attr('href','track.html?monitor=' + url);
      $("#current-index").show();
      $("#current-index").attr('href','index.html?monitor=' + url);

      var q = $.query_params();
      history.replaceState({}, '', '?' + ('debug' in q ? "debug&" : "") + (graph_position ? "position=" + graph_position + "&" : "") + (graph_highlight ? "highlight=" + graph_highlight + "&" : "") + (graph_theme ? "theme=" + graph_theme + "&" : "") + (q.min || q.min=="" ? "min&" : "") + 'monitor='+url);

      // Change url to return to current instance when reloading (because new subscription is made)
      $("input[name=votecontinue]").prop( "checked", false );

      monitor_instance_transformation(url);

      subscribe(url,false,function(){
        if (load || exec) {
          load_testset(exec);
        }
      });
    },
    error: function(a,b,c) {
      uidash_activate_tab("#tabnew");
      cockpit_dialogue('no-instance', 'input[name=instance-url]');
    }
  });
}// }}}

function monitor_instance_transformation(url) {// {{{
  $.ajax({
    type: "GET",
    url: url + "properties/transformation/",
    success: function(res){
      let trans = {};
      ['description','dataelements','endpoints','dslx'].forEach(t => {
        trans[t] = $('transformation > ' + t,res).attr('type') || 'none';
      });
      trans.extension = $('transformation > dslx',res).attr('extension') || 'txt';
      model_buttons_update(trans);
    }
  });
}// }}}
function model_buttons_update(trans) {// {{{
  // load model needs a transformation into the instance, save model one out of it
  save['transformation'] = trans;
  $("button[name=loadmodelfile]").prop('disabled',['description','dataelements','endpoints'].every(t => trans[t] == 'none'));
  if (trans.dslx == 'none') { $("button[name=savemodelfile]").prop('disabled',true); }
}// }}}
function savemodel_enable(enabled) {// {{{
  $("button[name=savemodelfile]").prop('disabled',!enabled || (save['transformation'] !== undefined && save['transformation'].dslx == 'none'));
}// }}}

function dataelements_newer(vals,seq) {// {{{
  return Object.fromEntries(Object.entries(vals).filter(([key,value]) => {
    if (seq < save['dataelements_seq'][key]) { return false; }
    save['dataelements_seq'][key] = seq;
    return true;
  }));
}// }}}
function monitor_instance_values(type,vals,first=false) {// {{{
  if (type == "dataelements" && save['state'] == "running") {
    let de = save[type].save();
    Object.entries(vals).forEach(([key,value]) => {
      let entry = $(de).find(' > dataelements > ' + key);
      if (entry.length > 0) {
        if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') {
          entry.text(value)
        } else {
          entry.text(JSON.stringify(value))
        }
      } else {
        let ele = $X('<' + key + ' xmlns="http://cpee.org/ns/properties/2.0"/>')
        if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') {
          $(ele).text(value)
        } else {
          $(ele).text(JSON.stringify(value))
        }
        $(de).find(' > dataelements').append(ele)
      }
    });
    save[type].content(de);
  } else {
    let url = $('body').attr('current-instance');
    return $.ajax({
      type: "GET",
      url: url + "/properties/" + type + "/",
      success: function(res){
        save[type].content(res);
        if (first) {
          document.dispatchEvent(eval(type + '_loaded'));
        }
        if (type == "endpoints") {
          save['endpoints_list'] = {};
          var tmp = {};
          let deferreds = [];
          $(res).find(" > endpoints > *").each(function(k,v) {
            let val = v.lastChild ? v.lastChild.nodeValue : '';
            save['endpoints_list'][v.localName] = val;
            let rep = $('body').attr('current-resources');
            let def = new $.Deferred();
            deferreds.push(def);
            $.ajax({
              url: rep + 'endpoints/' + encodeURIComponent(translate_endpoint($(v).text())),
              success: () => {
                tmp[v.tagName] = {};
                $.when.apply($, get_resource(rep,v.tagName,$(v).text(),tmp)).then(function(x) {
                  save['endpoints_cache'] = tmp;
                  def.resolve();
                  // when updating attributes clear the attributes, because they might change as well. New arguments are possible.
                  details_leave(true);
                  $('#dat_details').empty();
                });
              },
              error: () => { def.resolve() }
            });
            if (save['resources']) {
              let rep = save['resources'];
              let defr = new $.Deferred();
              deferreds.push(defr);
              $.ajax({
                url: rep + 'endpoints/' + encodeURIComponent(encodeURIComponent(translate_endpoint($(v).text()))),
                success: () => {
                  tmp[v.tagName] = {};
                  $.when.apply($, get_resource(rep,v.tagName,encodeURIComponent(translate_endpoint($(v).text())),tmp)).then(function(x) {
                    save['endpoints_cache'] = tmp;
                    def.resolve();
                    // when updating attributes clear the attributes, because they might change as well. New arguments are possible.
                    details_leave(true);
                    $('#dat_details').empty();
                  });
                },
                error: () => { def.resolve() }
              });
            }
          });
          $.when.apply($, deferreds).done(function(){
            if (save['graph_adaptor'] && !suspended_redrawing) {
              save['graph_adaptor'].redraw();
            }
          });
        } else if(type == "attributes") {
          $(" > attributes > *",res).each((k,v)=>{
            save['attributes_raw'][v.nodeName] = v.textContent;
            cpee.attributes[v.nodeName] = v.textContent;
          });
          document.dispatchEvent(eval(type + '_changed'));
          if ($(" > attributes > resources",res).length > 0) {
            save['resources'] = $(" > attributes > resources",res).text();
          } else {
            save['resources'] = undefined;
          }
          if ($('#modifiers').length > 0) {
            if ($('#modifiers > div').length == 0) {
              modifiers_display().then(function(){ modifiers_select(); });
            } else {
              modifiers_select();
            }
          }
          var text = $(" > attributes > info",res).text() + " (" + url.replace(/\/$/,'').split(/[\\/]/).pop() + ")";
          $('#title').text(text);
          document.title = text;
          if ($('body').attr('current-save')) {
            $('body').attr('current-save-dir',$(" > attributes > design_dir",res).text());
          }
          if (typeof history_init === 'function') { history_init(); }
          if ($('body').attr('current-logs')) {
            var uuid = $(" > attributes > uuid",res).text();
            $("#current-log").show();
            $("#shifted-log").show();
            $("#xml-log").show();
            $("#current-log").attr('href',$('body').attr('current-logs') + uuid + '.xes.yaml');
            $("#xml-log").attr('href',$('body').attr('current-logs') + uuid + '.xes.xml');
            $("#shifted-log").attr('href',$('body').attr('current-logs') + uuid + '.xes.shift.yaml');
            if ($("#current-log").text() == '') {
              $("#current-log").text(uuid + '.xes.yaml');
            }
            if ($("#shifted-log").text() == '') {
              $("#shifted-log").text(uuid + '.xes.shift.yaml');
            }
            if ($("#xml-log").text() == '') {
              $("#shifted-log").text(uuid + '.xes.xml');
            }
          }
        }
      }
    });
  }
} // }}}

function adaptor_init(url,theme,dslx) { //{{{
  // while inside and svgs are reloaded, do nothing here
  if (suspended_redrawing) { return; }
  if (graph_theme) { theme = graph_theme; }
  if (save['graph_theme'] != theme) {
    // while inside and svgs are reloaded, do nothing here
    suspended_redrawing = true;
    save['graph_theme'] = theme;
    save['graph_adaptor'] = new WfAdaptor($('body').data('base-themes') + '/' + theme + '/theme.js',function(graphrealization){
      graphrealization.illustrator.get_symbol = (target) => { //{{{
        if (save['endpoints_cache'][target]) {
          return save['endpoints_cache'][target].symbol;
        } else {
          return undefined;
        }
      } //}}}
      graphrealization.illustrator.get_properties = (target) => { //{{{
        if (save['endpoints_cache'][target]) {
          return save['endpoints_cache'][target].properties;
        } else {
          return undefined;
        }
      } //}}}
      graphrealization.draw_labels = (max,labels,dimensions,striped) => { //{{{
        // highlight
        if (graph_highlight) {
          graph_highlight_tasks.forEach((ele) => {
            let er = $('g[element-id=' + ele + ']').attr('element-row');
            styletext = 'svg rect[element-row="'+ er + '"], div.graphlast[element-row="'+ er + '"] {  fill: #' + graph_highlight_color + ' !important; background-color:  #' + graph_highlight_color + ' !important; } ';
            $('head').append('<style type="text/css">' + styletext + '</style>');
            scroll_into_view(ele);
          })
        }

        columns = draw_extended_columns(graphrealization,max,labels,dimensions,striped);

        // Add the last stripe (not for lr: its rows run to the right, the divs would only stack up below the graph)
        for (var i = 0; !graphrealization.illustrator.lr && i < max.row; i++) {
          var ele = $('<div element-row="' + i + '" class="graphlast ' + (i % 2 == 0 ? 'odd' : 'even') + '" style="grid-column: ' + (columns+2) + '; grid-row: ' + (i+2) + '; height: ' + dimensions.stripe_height + 'px">&#032;</div>');
          graphrealization.illustrator.svg.label_container.append(ele);
        }
      }; //}}}
      graphrealization.set_svg_container($('#graphcanvas'));
      graphrealization.set_label_container($('#graphgrid'));
      graphrealization.set_description($(dslx), true);
      graphrealization.notify = function(svgid) {
        var g = dslx_with_change(save['dslx'], graphrealization.get_description());
        save['graph'] = $X(g);
        save['graph'].removeAttr('svg-id');
        save['graph'].removeAttr('svg-type');
        save['graph'].removeAttr('svg-subtype');
        save['graph'].removeAttr('svg-label');
        document.dispatchEvent(graph_changed);
        $.ajax({
          type: "PUT",
          url: url + "/properties/dslx/",
          contentType: 'text/xml',
          headers: {
            'Content-ID': 'dslx',
            'CPEE-Event-Source': myid
          },
          data: g,
          error: report_model_failure
        });
        manifestation.events.click(svgid);
        format_instance_pos();
        if (manifestation.selected() == "unknown") { // nothing selected
          details_leave(false);
          $('#dat_details').empty();
        }
      };

      format_instance_pos();
      details_leave(false);
      $('#dat_details').empty();

      // while inside and svgs are reloaded, do nothing here
      suspended_redrawing = false;
    });
  } else {
    var svgid = manifestation.selected();
    save['graph_adaptor'].set_description($(dslx));
    manifestation.events.click(svgid);
    format_instance_pos();
  }
} //}}}

function monitor_graph_change(force) { //{{{
  var url = $('body').attr('current-instance');
  $.ajax({
    type: "GET",
    url: url + "/properties/dslx/",
    success: function(dslx){
      save['dslx'] = $(dslx.documentElement).serializePrettyXML();
      if (force || !save['graph'] || (save['graph'] && save['graph'].serializePrettyXML() != $(dslx.documentElement).serializePrettyXML())) {
        save['graph'] = $X(save['dslx']); // else a later change back to our own last edit looks like no change
        $.ajax({
          type: "GET",
          url: url + "/properties/attributes/theme/",
          success: function(res){
            adaptor_init(url,res,dslx);
          },
          error: function() {
            adaptor_init(url,'preset',dslx);
          }
        });
      }
    }
  });
} //}}}

function monitor_instance_dsl() {// {{{
  var url = $('body').attr('current-instance');
  $.ajax({
    type: "GET",
    dataType: "text",
    url: url + "/properties/dsl/",
    success: function(res){
      if (res != save['dsl']) {
        save['dsl'] = res;
        var ctv = $("#areadsl, #text_dsl");
        ctv.empty();

        res = format_code(res,false,true);
        res = res.replace(/activity\s+:([A-Za-z][a-zA-Z0-9_]+)/g,"<span class='activities' id=\"activity-$1\">activity :$1</span>");
        res = res.replace(/activity\s+\[:([A-Za-z][a-zA-Z0-9_]+)([^\]]*\])/g,"<span class='activities' id=\"activity-$1\">activity [:$1$2</span>");

        ctv.append(res);
        format_instance_pos();
      }
    }
  });
}// }}}

function monitor_instance_state() {// {{{
  var url = $('body').attr('current-instance');
  return $.ajax({
    type: "GET",
    url: url + "/properties/state/",
    dataType: "text",
    success: function(res){
      if (save['state_seq'] !== undefined) { return; }
      monitor_instance_state_change(res);
    }
  });
}// }}}

function events_hold(fn) {// {{{
  if (save['events_held']) {
    save['events_held'].push(fn);
  } else {
    fn();
  }
}// }}}
function events_release() {// {{{
  let held = save['events_held'] ?? [];
  save['events_held'] = undefined;
  held.forEach((fn) => { fn(); });
}// }}}
function monitor_instance_pos() {// {{{
  if (graph_position && graph_position == 'false') {
    save['instance_pos'] = [];
    format_visual_clear();
    format_instance_pos_load();
    events_release();
    return;
  };
  var url = $('body').attr('current-instance');
  save['events_held'] ??= [];
  $.ajax({
    type: "GET",
    url: url + "/properties/positions/",
    success: function(res){
      save['instance_pos'] = $("positions > *",res);
      format_visual_clear();
      format_instance_pos_load();
    },
    complete: function() {
      events_release();
    }
  });
}// }}}

function track_start(states,uuid,what,cls) {// {{{
  if (states[uuid]) { return; } // already running, or a late start after the end
  states[uuid] = { position: what, state: 'running' };
  let anon = save['instance_pos_anon'][what];
  if (anon && anon[cls] > 0) {
    anon[cls] -= 1; // most likely the snapshot entry itself, so it is already counted
    return;
  }
  format_visual_add(what,cls);
} // }}}
function track_end(states,uuid,what,cls) {// {{{
  let cur = states[uuid];
  if (cur && cur.state == 'done') { return; }
  states[uuid] = { position: what, state: 'done' };
  setTimeout(() => {delete states[uuid]},tracking_memory);
  let anon = save['instance_pos_anon'][what];
  if (!cur) { // start never seen, so it belongs to a snapshot entry, if any
    if (!anon || !(anon[cls] > 0)) { return; }
    anon[cls] -= 1;
  }
  format_visual_remove(what,cls);
} // }}}
function track_forget_running(states,what) {// {{{
  // counts were reset, so running uuids are no longer counted. ends of them
  // consume snapshot entries instead.
  for (const [uuid, ele] of Object.entries(states)) {
    if (ele.state == 'running' && (what == undefined || ele.position == what)) { delete states[uuid]; }
  }
} // }}}
function track_reset(states,cls) {// {{{
  track_forget_running(states);
  for (const ele of Object.values(save['instance_pos_anon'])) { ele[cls] = 0; }
  for (const [key, ele] of Object.entries(node_state)) {
    if (ele[cls] > 0) {
      ele[cls] = 0;
      format_visual_set(key);
    }
  }
} // }}}
function track_state_change(state) {// {{{
  if (state == "running") {
    track_reset(save['activity_red_states'],'active');
    track_reset(save['position_states'],'passive');
  }
  if (state == "stopped") {
    track_reset(save['activity_red_states'],'active');
    track_reset({},'vote');
    $('#votes').empty();
  }
} // }}}

function monitor_instance_running(content,event) {// {{{
  if (event == "calling" || event == "manipulating") {
    track_start(save['activity_red_states'],content['activity-uuid'],content.activity,"active");
  } else if (event == "done") {
    track_end(save['activity_red_states'],content['activity-uuid'],content.activity,"active");
  }
} // }}}
function monitor_instance_pos_mark(b) {// {{{
  if (b.uuid) {
    track_start(save['position_states'],b.uuid,b.position,"passive");
  } else { // set by user, behaves like a snapshot entry
    if (node_state[b.position] && node_state[b.position]['passive'] > 0) { return; }
    let anon = save['instance_pos_anon'][b.position] ??= {};
    anon['passive'] = 1;
    format_visual_add(b.position,"passive");
  }
} // }}}
function monitor_instance_pos_unmark(b) {// {{{
  if (b.uuid) {
    track_end(save['position_states'],b.uuid,b.position,"passive");
  } else { // set by user, clears the node
    track_forget_running(save['position_states'],b.position);
    if (save['instance_pos_anon'][b.position]) { save['instance_pos_anon'][b.position]['passive'] = 0; }
    if (node_state[b.position]) { node_state[b.position]['passive'] = 0; }
    format_visual_set(b.position);
  }
} // }}}
function monitor_instance_pos_change(content) {// {{{
  if (graph_position && graph_position == 'false') { return; }
  // unmark first, a single change may unmark and mark the same node (e.g. loops)
  if (content['unmark']) {
    $.each(content['unmark'],function(a,b){
      monitor_instance_pos_unmark(b);
    });
  }
  if (content['before']) {
    $.each(content['before'],function(a,b){
      monitor_instance_pos_mark(b);
    });
  }
  if (content['at']) {
    $.each(content['at'],function(a,b){
      monitor_instance_pos_mark(b);
    });
  }
  if (content['after']) {
    $.each(content['after'],function(a,b){
      monitor_instance_pos_mark(b);
    });
  }
} // }}}

function monitor_instance_state_change(notification) { //{{{
  // sometimes, out of sheer network routingness, stopping comes after stopped, which fucks the UI hard
  // thus, we are having none of it
  if (notification == 'stopping' && save['state'] == 'stopped')
    return;

  if ($('#trackcolumn').length > 0) {
    if (notification == "finished" || notification == "abandoned") {
      parent.closeIFrame(window.location.search);
    }
  }
  if (notification == "ready" || notification == "stopped" || notification == "running") {
    $("#state button").removeAttr('disabled');
  }

  if (notification != save['state']) {
    save['state'] = notification;

    var but = "";
    if (notification == "ready" || notification == "stopped") {
      $('#state_extended').show();
      $("button[name=state_start]").show();
      $("button[name=state_stop]").hide();
      $("button[name=state_abandon]").show();
    } else if (notification == "running") {
      $('#state_extended').hide();
      $("button[name=state_start]").hide();
      $("button[name=state_stop]").show();
      $("button[name=state_abandon]").hide();
    } else {
      $('#state_extended').hide();
      $("button[name=state_start]").hide();
      $("button[name=state_stop]").hide();
      $("button[name=state_abandon]").hide();
    }

    // disable all input, also check themes
    format_visual_forms();
    // remove all markings with state change
    if (save['graph_adaptor'] && save['graph_adaptor'].illustrator) {
      save['graph_adaptor'].illustrator.get_elements().removeClass('marked');
      localStorage.removeItem('marked');
      localStorage.removeItem('marked_from');
    }

    if (notification != "ready" && notification != "stopped" && notification != "running") {
      $('#parameters ui-content ui-area > button, ui-tabbed.parameters ui-content ui-area > button').attr('disabled','disabled');
      $('#state_any').hide();
    } else {
      $('#parameters ui-content ui-area > button, ui-tabbed.parameters ui-content ui-area > button').removeAttr('disabled');
      $('#state_any').show();
    }

    $("#state_text").text(notification);
  }
}   //}}}
function monitor_instance_vote_add(parts) {// {{{
  var ctv = $("#votes");

  astr = '';
  if ($("input[name=votecontinue]").is(':checked'))
    astr += "<button id='vote_to_continue-" + parts.activity + "-" + parts.key + "' onclick='$(this).attr(\"disabled\",\"disabled\");monitor_instance_vote_remove(\"" + parts.activity + "\",\"" + parts.key + "\",\"true\");'>" + parts.activity + "</button>";
  ctv.append(astr);
  format_visual_add(parts.activity,"vote")
}// }}}
function monitor_instance_vote_remove(activity,callback,value) {//{{{
  var url = $('body').attr('current-instance');
  $.ajax({
    type: "PUT",
    url: url + "/callbacks/" + callback,
    data: ({'continue': value}),
    error: report_failure
  });
  format_visual_remove(activity,"vote");
  $('#vote_to_continue-' + activity + '-' + callback).remove();
}//}}}

function start_instance() {// {{{
  var url = $('body').attr('current-instance');
  $.ajax({
    type: "PUT",
    url: url + "/properties/state/",
    data: ({value: "running"}),
    error: report_failure
  });
}// }}}
function aba_instance() {// {{{
  monitor_instance_state_change('abandoned');
  var url = $('body').attr('current-instance');
  $.ajax({
    type: "PUT",
    url: url + "/properties/state/",
    data: ({value: "abandoned"}),
    error: report_failure
  });
}// }}}
function stop_instance() {// {{{
  var url = $('body').attr('current-instance');
  $.ajax({
    type: "PUT",
    url: url + "/properties/state/",
    data: ({value: "stopping"}),
    error: report_failure
  });
}// }}}

function save_testsetfile() {// {{{
  var def = new $.Deferred();
  def.done(function(name,testset) {
    var ct = new Date();
    $('#savetestsetfile').attr('download',name + '.xml');
    $('#savetestsetfile').attr('href','data:application/xml;charset=utf-8;base64,' + $B64(testset.serializePrettyXML()));
    document.getElementById('savetestsetfile').click();
  });
  get_testset(def);
}// }}}

function get_testset(deferred) {// {{{
  var url = $('body').attr('current-instance');

  $.ajax({
    type: "GET",
    url: url + "/properties/",
    success: function(res){
      var testset = $X('<testset xmlns="http://cpee.org/ns/properties/2.0"/>');
      testset.append($(res.documentElement).children());
      $('testset > state',testset).remove();
      $('testset > status',testset).remove();
      $('testset > positions',testset).remove();
      $('testset > dsl',testset).remove();
      $('testset > description',testset).remove();
      $('testset > attributes > uuid',testset).remove();
      var name =  $('testset > attributes > info',testset).text();
      $('[xmlns]',testset).each((idx,ele) => {
        if (ele.parentNode.namespaceURI == ele.getAttribute('xmlns')) {
          ele.removeAttribute('xmlns');
        }
      });
      $.ajax({
        type: "GET",
        url: url + "/notifications/subscriptions/",
        success: async function(res){
          let values = $("subscriptions > subscription[url]",res);
          let subs = $X('<subscriptions xmlns="http://riddl.org/ns/common-patterns/notifications-producer/2.0"/>');
          let promises = [];
          let scount = 0;
          values.each(function(){
            let sid = $(this).attr('id');
            if (sid.match(/^_/)) {
              scount += 1;
              promises.push(
                $.ajax({
                  type: "GET",
                  url: url + "/notifications/subscriptions/" + sid,
                  error: report_failure
                }).then(function(a) {
                  subs.append($(a.documentElement));
                })
              );
            };
          });
          await Promise.all(promises);
          if (scount > 0) { testset.append(subs); }
          deferred.resolve(name,testset);
        },
        error: function() { deferred.reject(); report_failure(); }
      });

    },
    error: function() { deferred.reject(); report_failure(); }
  });
}// }}}
function save_svgfile() {// {{{
  var url = $('body').attr('current-instance');
  if (!save['graph_adaptor']) { return; } // no instance loaded

  var gc = $(save['graph_adaptor'].get_svg());
  $.ajax({
    type: "GET",
    url: url + "/properties/attributes/info/",
    success: function(res){
      $('#savesvgfile').attr('download',res + '.svg');
      $('#savesvgfile').attr('href','data:application/xml;charset=utf-8;base64,' + $B64(gc.serializePrettyXML()));
      document.getElementById('savesvgfile').click();
    },
    error: report_failure
  });
} // }}}

function save_modelfile() {// {{{
  var url = $('body').attr('current-instance');
  if (!save['graph_adaptor']) { return; } // no instance loaded

  let extension = (save['transformation'] && save['transformation'].extension) || 'txt';
  Promise.all([
    save['description'] !== undefined ? save['description'] : $.ajax({ type: "GET", url: url + "/properties/description/", dataType: 'text' }), // from the events, persist.rb might not have stored it yet
    $.ajax({ type: "GET", url: url + "/properties/attributes/info/" })
  ]).then(function([desc,info]){
    $('#savemodelfile').attr('download',info + '.' + extension);
    $('#savemodelfile').attr('href','data:application/xml;charset=utf-8;base64,' + $B64(desc));
    document.getElementById('savemodelfile').click();
  },function(xhr){
    append_to_log("failure", 'GET ' + url + '/properties/description/', xhr.status + ' ' + xhr.statusText);
  });
}// }}}
async function set_testset(testset,exec) {// {{{
  var url = $('body').attr('current-instance');
  var promises;

  var tset = $X('<properties xmlns="http://cpee.org/ns/properties/2.0"/>');

  // load old testsets. remove 12/2026
  $("testset > description manipulate, testset > dslx manipulate",testset).each((_,t) => {
    if ($('code',t).length == 0) {
      // only direct text nodes, children (if any) stay untouched
      let txt = $(t).contents().filter((_,n) => n.nodeType == Node.TEXT_NODE);
      let st = txt.text();
      txt.remove();
      let c = $X('<code xmlns="http://cpee.org/ns/description/1.0"/>');
          c.text(st);
      $(t).append(c);
    }
  });

  tset.append($("testset > executionhandler",testset));
  tset.append($("testset > positions",testset));
  tset.append($("testset > dataelements",testset));
  tset.append($("testset > documents",testset));
  tset.append($("testset > endpoints",testset));
  tset.append($("testset > attributes",testset));
  tset.append($("testset > description",testset));
  tset.append($("testset > dslx",testset));
  tset.append($("testset > transformation",testset));
  if (skip_location) {
    $('properties > attributes > info',tset).remove();
    $('properties > attributes > design_dir',tset).remove();
  }

  promises = [];
  promises.push(
    $.ajax({
      type: "GET",
      url: url + "/notifications/subscriptions/",
      error: report_failure
    }).then(async function(res) {
      var values = $("subscriptions > subscription[url]",res);
      var vals = {};
      values.each(function(){
        vals[$(this).attr('url')] = $(this).attr('id');
      });
      await load_testset_handlers(url,testset,vals);
    })
  );
  await Promise.all(promises);

  promises = [];
  promises.push(
    $.ajax({
      type: 'PATCH',
      url: url + "/properties/",
      contentType: 'text/xml',
      headers: {
       'Content-ID': 'properties',
       'CPEE-Event-Source': myid
      },
      data: tset.serializeXML(),
      error: report_failure
    })
  );
  await Promise.all(promises);

  document.dispatchEvent(model_loaded);
}// }}}

function load_testsetfile_after() { //{{{
  if (loading) return;
  loading = true;
  var files = $('#testsetfile').get(0).files;
  var reader = new FileReader();
  reader.onload = function(){
    set_testset($.parseXML(reader.result),false);
    document.getElementById('fuckchrome').reset();
    loading = false;
  }
  reader.onerror = function(){ console.log('error reading file'); loading = false; }
  reader.onabort = function(){ console.log('abort reading file'); loading = false; }
  reader.readAsText(files[0]);
} //}}}
function load_testsetfile() {// {{{
  if (loading) return;
  document.getElementById('testsetfile').click();
}// }}}

function load_modelfile_after() { //{{{
  if (loading) return;
  loading = true;
  var files = $('#modelfile').get(0).files;
  var reader = new FileReader();
  reader.onload = function(){
    var url = $('body').attr('current-instance');
    load_des(url,reader.result);
    loading = false;
  }
  reader.onerror = function(){ loading = false; }
  reader.onabort = function(){ loading = false; }
  reader.readAsText(files[0]);
} //}}}
function load_modelfile() {// {{{
  if (loading) return;
  document.getElementById('modelfile').click();
}// }}}

function load_testset(exec) {// {{{
  if (loading) return;
  loading = true;

  var name = $("#templates div.menuitem[data-selected=selected]").text();
  var url;
  if (name) {
    if ($('body').attr('current-templates').match(/\?/)) {
      url = $('body').attr('current-templates').replace(/\?/,name + '.xml?');
    } else {
      url = $('body').attr('current-templates') + name + ".xml";
    }
  } else {
    if ($('body').attr('load-testset').length > 0) {
      url = $('body').attr('load-testset');
    }
  }
  if (url) {
    $.ajax({
      cache: false,
      dataType: 'xml',
      url: url,
      success: function(res){
        save['dsl'] = null; // reload dsl and position under all circumstances
        details_leave(false);
        $('#dat_details').empty();

        document.title = "Untitled";
        set_testset(res,exec);
      },
      complete: function() {
        loading = false;
      }
    });
  }
}// }}}

async function load_des(url,model) { //{{{
  return $.ajax({
    type: "PUT",
    url: url + "/properties/description/",
    contentType: 'text/xml',
    headers: {
      'Content-ID': 'description',
      'CPEE-Event-Source': myid
    },
    data: model,
    error: report_failure,
    success: () => {
      document.dispatchEvent(model_loaded);
    }
  });
} //}}}

function load_testset_extract_handlers(inp,han,suburl) { //{{{
  inp.push("url="+encodeURIComponent(suburl).replace(/~/,'%7E'));
  $(">*",han).each(function(_,top){
    let events = [];
    let votes = [];
    $(">*",top).each(function(_,it){
      if (it.nodeName == 'event') {
        events.push($(it).text());
      }
      if (it.nodeName == 'vote') {
        votes.push($(it).text());
      }
    });
    if (events.length > 0) {
      inp.push("topic=" + $(top).attr('id'));
      inp.push("events=" + events.join(','));
    }
    if (votes.length > 0) {
      inp.push("topic=" + $(top).attr('id'));
      inp.push("votes=" + votes.join(','));
    }
  });
  return inp;
} //}}}

async function load_testset_handlers(url,testset,vals) {// {{{
  var promises = [];
  $("testset > subscriptions > *",testset).each(async function(){
    let han = this;
    let sid = $(han).attr('id');
    let suburl = $(han).attr('url');
    if (typeof(vals[suburl]) == 'undefined') {
      if ($("*",han).length > 0) {
        let inp = [];
        if (sid) { inp.push("id="+encodeURIComponent(sid)); }
        inp = load_testset_extract_handlers(inp,han,suburl);
        promises.push(
          $.ajax({
            type: "POST",
            url: url + "/notifications/subscriptions/",
            data: inp.join('&')
          })
        )
      }
    } else {
      if ($("*",han).length == 0) {
        $.ajax({
          type: "DELETE",
          url: url + "/notifications/subscriptions/" + vals[suburl] + '/'
        })
        delete vals[suburl];
      } else {
        let inp = load_testset_extract_handlers([],han,suburl);
        promises.push(
          $.ajax({
            type: "PUT",
            url: url + "/notifications/subscriptions/" + vals[suburl] + '/',
            data: inp.join('&')
          })
        )
      }
    }
  });
  return Promise.all(promises);
}// }}}

function format_visual_add(what,cls,sum=true) {//{{{
  if (node_state[what] == undefined)
    node_state[what] = {};
  if (node_state[what][cls] == undefined)
    node_state[what][cls] = 0;
  node_state[what][cls] += 1;
  if (sum == false && node_state[what][cls] > 1) {
    node_state[what][cls] = 1;
  }
  format_visual_set(what);
}//}}}
function format_visual_remove(what,cls,sum=true) {//{{{
  if (node_state[what] == undefined)
    node_state[what] = {};
  if (node_state[what][cls] == undefined)
    node_state[what][cls] = 0;
  node_state[what][cls] -= 1;
  if (node_state[what][cls] < 0)
    node_state[what][cls] = 0;
  if (sum == false && node_state[what][cls] < 0) {
    node_state[what][cls] = 0;
  }
  format_visual_set(what);
}//}}}

function scroll_into_view(what) { //{{{
  if (save['state'] != "running") return;
  var tcontainer = $('#modelling')[0];
  if ($('g[element-id="' + what + '"]').length > 0) {
    var telement = $('g[element-id="' + what + '"]')[0].getBBox().y;
    if (tcontainer.scrollTop > telement) {
      tcontainer.scroll( { top: telement - 5, behavior: 'smooth' } );
    }
    if (tcontainer.scrollTop + tcontainer.offsetHeight - 40  < telement) {
      tcontainer.scroll( { top: telement - tcontainer.offsetHeight + 40, behavior: 'smooth' } );
    }
  }
} //}}}

function format_visual_set(what) {//{{{
  if (node_state[what] != undefined) {
    if (node_state[what]['vote'] == undefined) node_state[what]['vote'] = 0;
    if (node_state[what]['active'] == undefined) node_state[what]['active'] = 0;
    if (node_state[what]['passive'] == undefined) node_state[what]['passive'] = 0;

    var votes = node_state[what]['vote'];
    var actives = node_state[what]['active'];
    var passives = node_state[what]['passive'];

    scroll_into_view(what);

    if (actives > 0 && votes > 0) {
      $('g[element-id="' + what + '"] .super .colon').each(function(a,b){
        b.setAttribute('class','colon necessary');
      });
    } else {
      $('g[element-id="' + what + '"] .super .colon').each(function(a,b){
        b.setAttribute('class','colon');
      });
    }
    if (actives > 0) {
      $('g[element-id="' + what + '"] .super .active').each(function(a,b){
        b.setAttribute('class','active necessary');
        var txt = b.childNodes[0];
        txt.nodeValue = actives;
      });
      $('g[element-id="' + what + '"] .super .exec').each(function(a,b){
        b.setAttribute('class','exec necessary');
      });
    } else {
      $('g[element-id="' + what + '"] .super .active').each(function(a,b){
        b.setAttribute('class','active');
      });
      $('g[element-id="' + what + '"] .super .exec').each(function(a,b){
        b.setAttribute('class','exec');
      });
    }
    if (votes > 0)
      $('g[element-id="' + what + '"] .super .vote').each(function(a,b){
        b.setAttribute('class','vote necessary');
        var txt = b.childNodes[0];
        txt.nodeValue = votes;
      });
    else
      $('g[element-id="' + what + '"] .super .vote').each(function(a,b){
        b.setAttribute('class','vote');
      });

    $.each(['#activity-' + what, 'g[element-id="' + what + '"] > g'],function(i,t){
      $(t).each(function(a,b){
        if      (actives > 0)  vs = 'active';
        else if (votes > 0)    vs = 'vote';
        else if (passives > 0) vs = 'passive';
        else                   vs = '';
        b.setAttribute("class",'activities ' + vs);
      });
    });
  }

}//}}}
function format_visual_clear() {//{{{
  node_state = {};
  $('.super .active').each(function(a,b){b.setAttribute('class','active');});
  $('.super .passive').each(function(a,b){b.setAttribute('class','passive');});
  $('.super .vote').each(function(a,b){b.setAttribute('class','vote');});
  $('.super .colon').each(function(a,b){b.setAttribute('class','colon');});
  $('.activities').each(function(a,b){
    if (b.hasAttribute('selected')) {
      b.setAttribute('class','activities selected');
    } else {
      b.setAttribute('class','activities');
    }
  });
  $('#votes').empty();

}//}}}
function format_visual_vote_clear() {//{{{
  node_state = {};
  $('.super .vote').each(function(a,b){b.setAttribute("class","vote");});
  $("#votes").empty();
 }//}}}

function format_instance_pos_load() { //{{{
  // counts were just cleared, they are rebuilt from the snapshot
  save['instance_pos_anon'] = {};
  track_forget_running(save['activity_red_states']);
  track_forget_running(save['position_states']);
  $(save['instance_pos']).each(function(){
    var taskname = this.nodeName;
    var taskstate = this.textContent;
    var anon = save['instance_pos_anon'][taskname] ??= {};
    var clss = ['passive']; // like position events, at and after are passive
    if (save['state'] == 'running' && taskstate == 'at') { clss.push('active'); }
    clss.forEach((cls) => {
      anon[cls] = (anon[cls] ?? 0) + 1;
      format_visual_add(taskname,cls);
    });
  });
} //}}}
function format_instance_pos() { //{{{
  // graph was redrawn, so only render the current state again
  Object.keys(node_state).forEach((what) => { format_visual_set(what); });
} //}}}

function format_visual_forms() { //{{{
  if (save['state'] != "ready" && save['state'] != "stopped") {
    $(paths).each(function(k,e){
      if ($(e).attr('contenteditable')) { $(e).attr('contenteditable','false'); }
      $(e).attr('disabled','disable');
    });
  } else {
    $(paths).each(function(k,e){
      if ($(e).attr('contenteditable')) { $(e).attr('contenteditable','true'); }
      $(e).removeAttr('disabled');
    });
  }
} //}}}

function format_code(res,skim,lnums) {// {{{
 try {
  res = res.replace(/&/g,'&amp;');
  res = res.replace(/</g,'&lt;');
  res = res.replace(/>/g,'&gt;');
  res = res.replace(/\t/g,'  ');
  res = res.replace(/\t/g,'  ');
  res = res.replace(/\r/g,'');
  res = res.replace(/\s*$/gm,'');
  res = res.replace(/^(\s*\n)*/m,'');

  if (res.match(/\S/)) {
    if (skim) format_text_skim(res);

    var m;
    var l = 1;
    while (m = res.match(/^ +|^(?!<div style=)|^$/m)) {
      m = m[0];
      var tm = (m.length + 2) * 0.6 + 2 * 0.6 + 4 * 0.6;
      var ln = (lnums ? l.sprintf("%03d") + ':&#160;' : '');
      res = res.replace(/^ +|^(?!<div style=)|^$/m,"<div style='text-indent:-" + tm + "em;margin-left:" + tm + "em'>" + ln + "&#160;".repeat(m.length));
      l++;
    }
    res = res.replace(/  /g," &#160;");
    res = res.replace(/\n$/g,"\n<div>&#160;");
    res = res.replace(/\n|$/g,"</div>\n");
  }
  } catch(e) {
    console.error('The description could not be formatted:', e);
  }
  return res;
}// }}}
function format_text(res) {// {{{
  res = res.replace(/&/g,'&amp;');
  res = res.replace(/</g,'&lt;');
  res = res.replace(/>/g,'&gt;');
  return res;
}// }}}
function format_text_skim(res) {// {{{
  var l = res.match(/^ */);
  l = l[0].length;
  res = res.replace(new RegExp("^ {" + l + "}",'mg'),'');
  return res;
}// }}}

function serialize_hash(ary) { //{{{
  var xml = $X('<content/>');
  $.each(ary,function(k,v) {
    if (k.match(/^[a-zA-Z][a-zA-Z0-9_]*$/)) {
      xml.append($X('<' + k + '>' + v + '</' + k + '>'));
    }
  });
  return xml.serializeXML();
} //}}}

function append_to_log(what,type,message) {//{{{
  let tpl = document.querySelector('#log_row');
  if (!tpl) { return; }
  var d = new Date();
  message = message.replace(/,\"/g,', "');
  message = message.replace(/,\{/g,', {');
  message = message.replace(/,\[/g,', [');
  message = message.replace(/:\"/g,': "');
  message = message.replace(/:\{/g,': {');
  message = message.replace(/:\[/g,': [');
  let row = $(document.importNode(tpl.content.firstElementChild,true));
  let tds = row.children('td');
  tds.eq(0).children('a').attr('title',d.strftime("[%d/%b/%Y %H:%M:%S]"));
  tds.eq(2).children('a').attr('title',what);
  tds.eq(4).text(type);
  if (type != 'description/change' && type != 'description/sync') {
    tds.eq(6).text(message);
  }
  $("#dat_log").prepend(row);
  var dle = $("#dat_log").children();
  if (dle.length > 100) {
    dle.slice(100).each((k,ele) => {
      $(ele).remove();
    });
  }
}//}}}

function ui_pos(e,bl) { //{{{
  var url = $('body').attr('current-instance');
  var coll = [];
  $('g.element.primitive > g.activities.active, g.element.primitive > g.activities.passive').each(function(a,b){
    coll.push([$(b).parent().attr('element-id'), $(b).parent().attr('element-type') == 'stop' ? 'after' : 'at']);
  });
  coll = bl(coll);
  var vals = "";
  $(coll).each(function(k,ele){
    vals += "<" + ele[0] + ">" + ele[1] + "</"  + ele[0] + ">";
  });
  vals = "<positions xmlns='http://cpee.org/ns/properties/2.0'>" + vals + "</positions>";
  $.ajax({
    type: "PUT",
    url: url + "/properties/positions/",
    contentType: 'application/xml',
    headers: {
     'Content-ID': 'positions',
     'CPEE-Event-Source': myid
    },
    data: vals,
    error: report_failure
  });
} //}}}
function del_ui_pos(e) { //{{{
  ui_pos(e,function(coll){
    coll.splice(coll.findIndex((ele)=>ele[0] == $(e).attr('id')),1);
    return coll;
  });
} //}}}
function add_ui_pos(e) { //{{{
  ui_pos(e,function(coll){
    coll.push([$(e).attr('id'), e.nodeName == 'stop' ? 'after' : 'at']);
    return coll;
  });
} //}}}

function report_failure(xhr,status,error){ //{{{
  // used as ajax error callback, this is the request
  append_to_log("failure", this.type + ' ' + this.url, xhr.status + ' ' + (error || status));
} //}}}
function report_model_failure(xhr,status,error){ //{{{
  // if the server sends a real error, dont reload, we handle in sse, only if
  // the server is down or we fail on riddl facade, reload
  if (xhr.status == 0 || xhr.status >= 500) { monitor_graph_change(true); }
} //}}}
