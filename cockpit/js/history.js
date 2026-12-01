var history_es;
var history_es_url;

function history_url(...parts) { //{{{
  return $.path_join($('body').attr('current-history'),'instances',save.attributes_raw.uuid,'commits',...parts);
} //}}}

function history_unavailable() { //{{{
  $('#dat_history').empty().addClass('unavailable');
} //}}}

function history_close() { //{{{
  if (history_es) { history_es.close(); }
  history_es = undefined;
  history_es_url = undefined;
} //}}}

function history_init() { //{{{
  if (!$('body').attr('current-history') || !save.attributes_raw || !save.attributes_raw.uuid) {
    history_close();
    history_unavailable();
    return;
  }
  let url = history_url();
  if (history_es && history_es_url == url && history_es.readyState != EventSource.CLOSED) { return; }
  history_close();
  history_list().then(function(){
    history_es_url = url;
    history_es = new EventSource(url);
    history_es.onmessage = function() { history_list(); };
  });
} //}}}

function history_list() { //{{{
  return $.ajax({
    type: 'GET',
    url: history_url(),
    dataType: 'json',
    cache: false,
    success: function(res) {
      let tab = $('#dat_history');
      tab.empty().removeClass('unavailable');
      (res.commits || []).forEach(function(c,i){
        let tr = $('<tr></tr>');
        let date = new Date(c.time).strftime('%y-%m-%d %H:%M:%S');
        tr.append($("<td class='fixed'></td>").text(date));
        tr.append($("<td class='long'></td>").text(c.message));
        if (i == 0) {
          tr.append($("<td class='fixed'></td>"));
        } else {
          tr.append($("<td class='fixed'></td>").append($('<button>load</button>').attr('title','load this version into the instance').on('click',function(){ history_confirm(this,c.uuid,date); })));
        }
        tab.append(tr);
      });
    },
    error: function() {
      history_unavailable();
    }
  });
} //}}}

function history_confirm(target,commit,date) { //{{{
  let dlg = cockpit_dialogue('history-load', target);
  dlg.find('button').off('click.historyload').on('click.historyload', function(){
    uidash_dialogue_close(dlg);
    history_load(commit,date);
  });
} //}}}

function history_load(commit,date) { //{{{
  if (loading) return;
  loading = true;
  $.ajax({
    type: 'GET',
    url: history_url(commit,'testset'),
    dataType: 'xml',
    cache: false,
    success: function(res) {
      save['dsl'] = null;
      details_leave(false);
      $('#dat_details').empty();
      $('testset > description > *',res).first().attr('change','promoted from ' + date);
      set_testset(res,false);
    },
    error: report_failure,
    complete: function() {
      loading = false;
    }
  });
} //}}}
