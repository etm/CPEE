function llmmodel_is_form_element(el) { //{{{
  if (!el || el === document.body || el === document.documentElement) { return false; }
  return $(el).is('input, textarea, select, button, [contenteditable]:not([contenteditable=false])') || el.isContentEditable;
} //}}}

function llmmodel_focus_end(el) { //{{{
  el.focus();
  let range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  let sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
} //}}}

var llmmodel_text_cache = {};
var llmmodel_text_seq = 0;

function llmmodel_text_show(text,cls) { //{{{
  $('#text_content').removeClass('loading error').addClass(cls || '').text(text);
} //}}}

function llmmodel_text_update() { //{{{
  if ($('#tabtext').hasClass('inactive')) { return; }
  let method = $('#text_method').val();
  if (method == 'dsl') {
    $('#text_content').addClass('hidden');
    $('#text_dsl').removeClass('hidden');
    return;
  }
  $('#text_dsl').addClass('hidden');
  $('#text_content').removeClass('hidden');

  let seq = ++llmmodel_text_seq;
  let llm = $('#llms').val() || default_llm;
  let key = method == 'llm' ? method + ' ' + llm : method;

  $.ajax({
    type: 'GET',
    url: $('body').attr('current-instance') + '/properties/dslx/',
    dataType: 'text'
  }).done(function(dslx){
    if (seq != llmmodel_text_seq) { return; }
    let cached = llmmodel_text_cache[key];
    if (cached && cached.dslx == dslx) {
      llmmodel_text_show(cached.text);
      return;
    }

    const form = new FormData();
    form.append('rpst_xml', new Blob([dslx], { type: 'text/xml' }));
    let interaction = undefined;
    if (method == 'llm') {
      form.append('llm', new Blob([llm], { type: 'text/plain' }));
      interaction = create_interaction_uuid();
      send_expositions(interaction,[[{ 'type': 'LLM Text', 'lifecycle': 'start', 'artefact': 'Message', 'llm': llm }, 'Create text description of the CPEE-Tree (text tab)']]);
    }
    llmmodel_text_show('','loading');

    $.ajax({
      url: $('body').attr('current-llm-service') + '/text/' + method + '/',
      data: form,
      cache: false,
      contentType: false,
      processData: false,
      method: 'POST'
    }).done(function(data, stat, xhr){
      llmmodel_text_cache[key] = { dslx: dslx, text: data.output_text };
      if (interaction) {
        send_expositions(interaction,[
          [{ 'type': 'LLM Text', 'lifecycle': 'result', 'artefact': 'Tokens', 'llm': llm }, JSON.stringify(used_tokens(xhr))],
          [{ 'type': 'LLM Text', 'lifecycle': 'result', 'artefact': 'LLM Text', 'llm': llm }, data.output_text]
        ]);
      }
      if (seq != llmmodel_text_seq) { return; }
      llmmodel_text_show(data.output_text);
    }).fail(function(xhr){
      if (interaction) {
        send_expositions(interaction,[
          [{ 'type': 'LLM Text', 'lifecycle': 'failed', 'artefact': 'Tokens', 'llm': llm }, JSON.stringify(used_tokens(xhr))],
          [{ 'type': 'LLM Text', 'lifecycle': 'failed', 'artefact': 'Message', 'llm': llm }, xhr_error(xhr)]
        ]);
      }
      if (seq != llmmodel_text_seq) { return; }
      llmmodel_text_show(xhr_error(xhr),'error');
    });
  });
} //}}}

$(document).ready(function() { //{{{
  document.addEventListener('uidash:activate_tab',function(e){
    if (e.detail.active == 'text') { llmmodel_text_update(); }
  });
  document.addEventListener('graph:changed',llmmodel_text_update);
  $(document).on('change','#text_method',llmmodel_text_update);

  document.addEventListener('keydown',function(e){
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) { return; }
    if (e.key.length != 1) { return; }
    if (llmmodel_is_form_element(document.activeElement)) { return; }
    if ($('div.contextmenu:visible, div.menu:visible').length > 0) { return; }
    uidash_activate_tab('#tabchat');
    llmmodel_focus_end($('#prompt')[0]);
  },true);
}); //}}}
