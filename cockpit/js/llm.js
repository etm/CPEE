var last_model_before_generation = undefined;
var default_llm = "gemini-3.1-flash-lite";

function xhr_error(xhr) { //{{{
  if (xhr.responseJSON && xhr.responseJSON.error) {
    return xhr.responseJSON.error;
  }
  if (xhr.responseText) {
    return 'LLM Service not reachable (request status ' + xhr.status + ')!'
  }
  return xhr.statusText;
} //}}}
function create_interaction_uuid() { //{{{
  return ([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
} //}}}
function no_tokens() { //{{{
  return { input: 0, output: 0 };
} //}}}
function used_tokens(xhr) { //{{{
  let t = no_tokens();
  let h = xhr && xhr.getResponseHeader ? xhr.getResponseHeader('CPEE-LLM-Used-Tokens') : null;
  if (h) {
    let i = h.match(/input=(\d+)/);
    let o = h.match(/output=(\d+)/);
    if (i) { t.input = parseInt(i[1]); }
    if (o) { t.output = parseInt(o[1]); }
  }
  return t;
} //}}}
function add_tokens(a,b) { //{{{
  return { input: a.input + b.input, output: a.output + b.output };
} //}}}
function with_tokens(text,tokens) { //{{{
  return text + ' (' + tokens.input + ' ￪TK, ' + tokens.output + ' ￬TK)';
} //}}}

function add_prompt(input,content) { //{{{
  const range = document.createRange();
  const selection = window.getSelection();
  range.selectNodeContents(input[0]);
  selection.removeAllRanges();
  selection.addRange(range);
  document.execCommand('insertText', false, content);
} //}}}

function call_llm_service_intent(input, llm, llms, dslx, messages, documents, interaction, depth=0, tokens=no_tokens()) { //{{{
  let def = new $.Deferred();

  (async () => {
    try {
      const intent_form = new FormData();
      intent_form.append("user_input", new Blob([input], { type: "text/plain" }));
      intent_form.append("llm", new Blob([llm], { type: "text/plain" }));

      let intent_req = $.ajax({
        url: $('body').attr('current-llm-service') + '/intent/',
        data: intent_form,
        contentType: false,
        processData: false,
        cache: false,
        method: 'POST'
      });
      let intent;
      try {
        intent = await intent_req;
        tokens = add_tokens(tokens,used_tokens(intent_req));
        send_expositions(interaction,[[{ 'type': 'Intent Handling', 'lifecycle': 'result', 'artefact': 'Tokens', 'llm': llm }, JSON.stringify(used_tokens(intent_req))]]);
      } catch (xhr) {
        tokens = add_tokens(tokens,used_tokens(xhr));
        send_expositions(interaction,[[{ 'type': 'Intent Handling', 'lifecycle': 'failed', 'artefact': 'Tokens', 'llm': llm }, JSON.stringify(used_tokens(xhr))]]);
        throw xhr;
      }

      if (intent === null) {
        // no intent matched at all
        ui.success(llms,with_tokens("Your request seems to be not about process modelling (or anything covered by the installed plugins).",tokens));
        send_expositions(interaction,[[{ 'type': 'Intent Handling', 'lifecycle': 'denied', 'artefact': 'Message', 'llm': llm }, "Request denied. Only process modelling allowed."]]);
        def.resolve(null,tokens);
        return;
      }

      if (typeof intent === 'object' && Object.keys(intent).length === 0) {
        // no specific plugin matched: proceed normally with the original input
        def.resolve(input,tokens);
        return;
      }

      const call_form = new FormData();
      call_form.append("user_input", new Blob([input], { type: "text/plain" }));
      call_form.append("llm", new Blob([llm], { type: "text/plain" }));
      (intent.required_input || []).forEach(function(name){
        if (name === 'model') {
          call_form.append("dslx", new Blob([dslx], { type: "text/xml" }));
        } else if (name === 'documents') {
          call_form.append("documents", new Blob([JSON.stringify(documents)], { type: "application/json" }));
        } else if (name === 'messages') {
          call_form.append("messages", new Blob([messages], { type: "text/plain" }));
        }
      });

      let response;
      console.log(intent.url);
      let plugin_req = $.ajax({
        url: intent.url,
        data: call_form,
        cache: false,
        contentType: false,
        processData: false,
        method: 'PUT'
      });
      try {
        response = await plugin_req;
        tokens = add_tokens(tokens,used_tokens(plugin_req));
        send_expositions(interaction,[[{ 'type': 'Intent Handling', 'lifecycle': 'result', 'artefact': 'Tokens', 'llm': llm }, JSON.stringify(used_tokens(plugin_req))]]);
      } catch (xhr) {
        tokens = add_tokens(tokens,used_tokens(xhr));
        let trimmed_url = intent.url.replace(/\/+$/, '');
        ui.error(llms,with_tokens("The intent plugin \'" + trimmed_url.substr(trimmed_url.lastIndexOf('/') + 1) + "\' is not working properly.",tokens));
        send_expositions(interaction,[
          [{ 'type': 'Intent Handling', 'lifecycle': 'failed', 'artefact': 'Tokens', 'llm': llm }, JSON.stringify(used_tokens(xhr))],
          [{ 'type': 'Intent Handling', 'lifecycle': 'failed', 'artefact': 'Message', 'llm': llm }, "The intent plugin \'" + trimmed_url.substr(trimmed_url.lastIndexOf('/') + 1) + "\' is not working properly."]
        ]);
        def.resolve(null,tokens);
        return;
      }

      let filled_output;
      if (intent.output_template) {
        filled_output = intent.output_template;
        if (response !== null && typeof response === 'object') {
          Object.keys(response).forEach(function(key){
            filled_output = filled_output.split('%%%' + key).join(response[key]);
          });
        } else {
          filled_output = filled_output.replace('%%%', response);
        }
      } else {
        filled_output = response;
      }

      if (intent.output == 'chat') {
        ui.success(llms,with_tokens(filled_output,tokens));
        send_expositions(interaction,[[{ 'type': 'Intent Handling', 'lifecycle': 'result', 'artefact': 'LLM Text', 'llm': llm }, filled_output]]);
        def.resolve(null,tokens);
      } else if (intent.output == 'reintent' && filled_output !== input && depth < 3) {
        send_expositions(interaction,[[{ 'type': 'Intent Handling', 'lifecycle': 'intermediate', 'artefact': 'LLM Text', 'llm': llm }, filled_output]]);
        // repeat the process of looking for a plugin/intent, using the filled output as the new input
        // (at most 3 times, to avoid endless plugin loops)
        call_llm_service_intent(filled_output,llm,llms,dslx,messages,documents,interaction,depth + 1,tokens).done((result,rtokens) => {
          def.resolve(result,rtokens);
        }).fail((xhr,rtokens) => {
          def.reject(xhr,rtokens);
        });
      } else {
        def.resolve(filled_output,tokens);
      }
    } catch (xhr) {
      def.reject(xhr,tokens);
    }
  })();

  return def.promise();
} //}}}

function call_llm_service_model(dslx,input,llm,prompt_type) { //{{{
  const formData = new FormData();
  const blob1 = new Blob([dslx], { type: "text/xml" });
  formData.append("rpst_xml", blob1);
  const blob2 = new Blob([input], { type: "text/plain" });
  formData.append("user_input", blob2);
  const blob3 = new Blob([llm], { type: "text/plain" });
  formData.append("llm", blob3);
  const blob4 = new Blob([prompt_type], { type: "text/plain" });
  formData.append("prompt_type", blob4);
  if (prompt_type == 'adapt_endpoints') {
    const blob5 = new Blob([save['endpoints'].save_text()], { type: "text/xml" });
    formData.append("endpoints", blob5);
  }

  let def = new $.Deferred();

  jQuery.ajax({
    url: $('body').attr('current-llm-service'),
    data: formData,
    cache: false,
    contentType: false,
    processData: false,
    method: 'POST',
    success: function(data, status, xhr){
      def.resolve(data, used_tokens(xhr));
    },
    error:  function(xhr, status, data) {
      def.reject(xhr);
    }
  });

  return def.promise();
} //}}}
function call_llm_service_dataflow(model,input,llm) { //{{{
  const formData = new FormData();
  const blob1 = new Blob([model], { type: "text/xml" });
  formData.append("rpst_xml", blob1);
  const blob2 = new Blob([input], { type: "text/plain" });
  formData.append("user_input", blob2);
  const blob3 = new Blob([llm], { type: "text/plain" });
  formData.append("llm", blob3);

  let def = new $.Deferred();

  jQuery.ajax({
    url: $('body').attr('current-llm-service') + '/dataflow/',
    data: formData,
    cache: false,
    contentType: false,
    processData: false,
    method: 'POST',
    success: function(data, status, xhr){
      def.resolve(data, used_tokens(xhr));
    },
    error:  function(xhr, status, data) {
      def.reject(xhr);
    }
  });

  return def.promise();
} //}}}
function call_llm_service_validation(model,llm) { //{{{
  const formData = new FormData();
  const blob1 = new Blob([model], { type: "text/xml" });
  formData.append("rpst_xml", blob1);
  const blob2 = new Blob([llm], { type: "text/plain" });
  formData.append("llm", blob2);

  let def = new $.Deferred();

  jQuery.ajax({
    url: $('body').attr('current-llm-service') + '/validate/xml/',
    data: formData,
    cache: false,
    contentType: false,
    processData: false,
    method: 'POST',
    success: function(data, status, xhr){
      def.resolve(data, used_tokens(xhr));
    },
    error:  function(xhr, status, data) {
      def.reject(xhr);
    }
  });

  return def.promise();
} //}}}

function call_llm_text_service(prompt,llms,action,interaction) { //{{{
  let myllm = llms.find(":selected").val();
  if (myllm === undefined){ myllm = default_llm; }
  const info = save.attributes_raw.info;
  const formData = new FormData();
  const first = new Blob([save['dslx']], { type: "text/xml" });
  formData.append("rpst_xml", first);
  const second = myllm;
  formData.append("llm", second);

  jQuery.ajax({
    url: $('body').attr('current-llm-service') + '/text/llm/',
    data: formData,
    cache: false,
    contentType: false,
    processData: false,
    method: 'POST',
    success: function(data, stat, xhr){
      let tokens = used_tokens(xhr);
      if (action=="show"){
        add_prompt(prompt,data["output_text"]);
      } else if (action=="file") {
        $('#savetext').attr('download', info + '.txt');
        const encodedText = encodeURIComponent(data["output_text"]);
        const dataUri = "data:text/plain;charset=utf-8," + encodedText;
        const link = document.getElementById("savetext");
        link.href = dataUri;
        link.click();
      };
      ui.success(llms,with_tokens(data.status,tokens));
      send_expositions(interaction,[
        [{ 'type': 'LLM Text', 'lifecycle': 'result', 'artefact': 'Tokens', 'llm': myllm }, JSON.stringify(tokens)],
        [{ 'type': 'LLM Text', 'lifecycle': 'result', 'artefact': 'Message', 'llm': myllm }, data.status]
      ]);
    },
    error:  function(xhr, stat, data) {
      let tokens = used_tokens(xhr);
      ui.error(llms,with_tokens(xhr_error(xhr),tokens));
      send_expositions(interaction,[
        [{ 'type': 'LLM Text', 'lifecycle': 'failed', 'artefact': 'Tokens', 'llm': myllm }, JSON.stringify(tokens)],
        [{ 'type': 'LLM Text', 'lifecycle': 'failed', 'artefact': 'Message', 'llm': myllm }, xhr_error(xhr)]
      ]);
    }
  });
} //}}}

function diff_summary_rec(el, nodes) { //{{{
  function hash_str(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
  }

  function serialize_clean(node) {
    let clone = node.cloneNode(true);
    (function strip(n){
      for (let i = n.childNodes.length - 1; i >= 0; i--) {
        let c = n.childNodes[i];
        if (c.nodeType === 3 && /^\s*$/.test(c.nodeValue)) { n.removeChild(c); }
        else if (c.nodeType === 1) { strip(c); }
      }
    })(clone);
    return new XMLSerializer().serializeToString(clone);
  }

  $(el).children().each(function(){
    let child = this;
    let id = child.getAttribute('id');
    let eid = child.getAttribute('eid');
    if (id !== null) {
      let fields = {};
      for (let i = 0; i < child.attributes.length; i++) {
        fields[child.attributes[i].name] = child.attributes[i].value;
      }
      $(child).children().each(function(){
        let name = this.localName || this.nodeName;
        if (name === 'parameters') {
          $(this).children().each(function(){
            let pname = this.localName || this.nodeName;
            fields[pname] = serialize_clean(this);
          });
        } else {
          fields[name] = serialize_clean(this);
        }
      });
      nodes.push({ id: id, type: 'task', fingerprint: hash_str(serialize_clean(child)), fields: fields });
    } else if (eid !== null) {
      let fields = {};
      for (let i = 0; i < child.attributes.length; i++) {
        fields[child.attributes[i].name] = child.attributes[i].value;
      }
      let attr_parts = Object.keys(fields).sort().map(function(k){ return k + '=' + fields[k]; });
      let child_parts = [];
      $(child).children().each(function(){
        let name = this.localName || this.nodeName;
        if (name.charAt(0) === '_') {
          let serialized = serialize_clean(this);
          fields[name] = serialized;
          child_parts.push(serialized);
        }
      });
      let branch_names = ['parallel_branch','alternative','otherwise'];
      let tag_name = child.localName || child.nodeName;
      let type = branch_names.indexOf(tag_name) !== -1 ? 'branch' : 'gateway';
      nodes.push({ id: eid, type: type, fingerprint: hash_str(attr_parts.concat(child_parts).join('|')), fields: fields });
    }
    diff_summary_rec(child, nodes);
  });
} //}}}
function diff_summary(model_old, model_new) { //{{{
  // depth_first traverse both model_old and model_new:
  // all elements with an attribute @id are tasks
  // all elements with an attribute @eid are a gateway, except parallel_branch, alternative and otherwise elements, which are a branch
  // these are the ones included in the list that results from traversal
  // while traversing:
  // for any element that has an @id calculate a fingerprint that contains the whole content
  // for any element that has an @eid calculate a fingerprint for all its attributes and direct children elements whos name starts with a _

  // after traversal: compare the old_nodes with the new_nodes list by their ids and types (task, gateway)
  // if nodes are in the old_nodes but not in the new_nodes they have been deleted
  // if nodes are in the new_nodes but not in the old_nodes they have been added
  // if nodes of the old_nodes are in a new position in the new_nodes they have been moved
  // if the fingerprint of nodes is not identical, their parameters have been changed
  // if the fingerprint of nodes is not identical, investigate which children or attributes of the nodes have differnt text content

  // collect all the changes

  // if more that 3 nodes are affected by any change summarize, combining types that share the same operation: "7 tasks, 3 gateways, and 2 branches have been added, 1 task has been changed"
  // if 3 or less nodes are affected name them "Tasks a3, a2 and a1 have been moved. Parameters of node a1 have been changed."
  // More examples: Task a1 had the attribute "color" changed.
  // More examples: Task a1 had its "color" changed.
  // More examples: Task a1 had its "parameters" changed.

  // the function returns the textual summary of the differences.

  function to_root(model) {
    if (typeof model === 'string') { return $X(model).get(0); }
    if (model && model.jquery) { return model.get(0); }
    return model;
  }

  let old_nodes = [];
  let new_nodes = [];
  diff_summary_rec(to_root(model_old), old_nodes);
  diff_summary_rec(to_root(model_new), new_nodes);

  let old_index = {};
  old_nodes.forEach(function(n,i){ old_index[n.type + ':' + n.id] = { pos: i, node: n }; });
  let new_index = {};
  new_nodes.forEach(function(n,i){ new_index[n.type + ':' + n.id] = { pos: i, node: n }; });

  let added = [];
  let deleted = [];
  let moved = [];
  let changed = [];

  old_nodes.forEach(function(n){
    if (!(n.type + ':' + n.id in new_index)) { deleted.push({ id: n.id, type: n.type }); }
  });
  new_nodes.forEach(function(n){
    if (!(n.type + ':' + n.id in old_index)) { added.push({ id: n.id, type: n.type }); }
  });

  let common_old_order = old_nodes.filter(function(n){ return (n.type + ':' + n.id) in new_index; }).map(function(n){ return n.type + ':' + n.id; });
  let common_new_order = new_nodes.filter(function(n){ return (n.type + ':' + n.id) in old_index; }).map(function(n){ return n.type + ':' + n.id; });
  let new_pos_of = {};
  common_new_order.forEach(function(key,i){ new_pos_of[key] = i; });

  // longest increasing subsequence of new-positions (in old order): the nodes that
  // stay in relative order across both versions, i.e. did NOT move. Everything else
  // did move. This avoids flagging every node between an actually-moved node's old
  // and new position as "moved" too.
  let seq = common_old_order.map(function(key){ return new_pos_of[key]; });
  let dp = new Array(seq.length).fill(1);
  let prev = new Array(seq.length).fill(-1);
  let best = -1;
  for (let i = 0; i < seq.length; i++) {
    for (let j = 0; j < i; j++) {
      if (seq[j] < seq[i] && dp[j] + 1 > dp[i]) {
        dp[i] = dp[j] + 1;
        prev[i] = j;
      }
    }
    if (best === -1 || dp[i] > dp[best]) { best = i; }
  }
  let in_lis = new Array(seq.length).fill(false);
  for (let k = best; k !== -1; k = prev[k]) { in_lis[k] = true; }

  common_old_order.forEach(function(key,i){
    let old_entry = old_index[key];
    let new_entry = new_index[key];
    let id = old_entry.node.id;
    let type = old_entry.node.type;
    if (!in_lis[i]) { moved.push({ id: id, type: type }); }
    if (old_entry.node.fingerprint !== new_entry.node.fingerprint) {
      let old_fields = old_entry.node.fields;
      let new_fields = new_entry.node.fields;
      let field_names = Array.from(new Set(Object.keys(old_fields).concat(Object.keys(new_fields))));
      let diff_fields = field_names.filter(function(f){ return old_fields[f] !== new_fields[f]; });
      changed.push({ id: id, type: type, fields: diff_fields });
    }
  });

  // when the llm fucks up the ids or eids, this result is fucked as well. And
  // by fucking up i mean, omitting the ids, or changing them all. Oh well.
  // Better than nothing.

  let affected = new Set(added.concat(deleted,moved,changed).map(function(e){ return e.type + ':' + e.id; }));
  if (affected.size === 0) {
    return "No changes to the model have been made.";
  }

  // constructing the output
  function join_names(names) {
    if (names.length <= 1) { return names.join(''); }
    if (names.length === 2) { return names[0] + ' and ' + names[1]; }
    return names.slice(0,-1).join(', ') + ' and ' + names[names.length-1];
  }

  function type_word(type, count) {
    if (type === 'task') { return count === 1 ? 'task' : 'tasks'; }
    if (type === 'branch') { return count === 1 ? 'branch' : 'branches'; }
    return count === 1 ? 'gateway' : 'gateways';
  }

  const categories = ['added','deleted','moved','changed'];
  const lists = { added: added, deleted: deleted, moved: moved, changed: changed };

  if (affected.size > 3) {
    const action = { added: 'been added', deleted: 'been deleted', moved: 'been moved', changed: 'been changed' };
    function join_oxford(items) {
      if (items.length <= 1) { return items.join(''); }
      if (items.length === 2) { return items[0] + ' and ' + items[1]; }
      return items.slice(0,-1).join(', ') + ', and ' + items[items.length-1];
    }
    let parts = [];
    categories.forEach(function(c){
      let type_counts = ['task','gateway','branch'].map(function(t){
        return { type: t, count: lists[c].filter(function(e){ return e.type === t; }).length };
      }).filter(function(tc){ return tc.count > 0; });
      if (type_counts.length === 0) { return; }
      let pieces = type_counts.map(function(tc){ return tc.count + ' ' + type_word(tc.type, tc.count); });
      let total = type_counts.reduce(function(sum,tc){ return sum + tc.count; }, 0);
      let verb = total === 1 ? 'has' : 'have';
      parts.push(join_oxford(pieces) + ' ' + verb + ' ' + action[c]);
    });
    let text = parts.join(', ') + '.';
    return text.charAt(0).toUpperCase() + text.slice(1);
  } else {
    let sentences = [];
    const action = { added: 'added', deleted: 'deleted', moved: 'moved', changed: 'changed' };
    categories.forEach(function(c){
      ['task','gateway','branch'].forEach(function(t){
        let entries = lists[c].filter(function(e){ return e.type === t; });
        if (entries.length === 0) { return; }
        if (c === 'changed' && entries.length === 1) {
          let e = entries[0];
          let subj = e.type === 'task' ? 'Task ' : (e.type === 'branch' ? 'Branch ' : 'Gateway ');
          let field_text;
          if (e.fields.length === 0) {
            field_text = '"parameters"';
          } else {
            field_text = join_names(e.fields.map(function(f){ return '"' + f + '"'; }));
          }
          sentences.push(subj + e.id + ' had its ' + field_text + ' changed.');
          return;
        }
        let names = join_names(entries.map(function(e){ return e.id; }));
        let subj = type_word(t, entries.length);
        subj = subj.charAt(0).toUpperCase() + subj.slice(1) + ' ';
        let verb = entries.length === 1 ? ' has been ' : ' have been ';
        sentences.push(subj + names + verb + action[c] + '.');
      });
    });
    return sentences.join(' ');
  }
} //}}}

function set_cpee_model(cpee_xml) { //{{{
  let root = $X(cpee_xml).get(0);
  if (root.childElementCount === 0) {
    root.textContent = '';
  }
  root.setAttribute('dir', save['graph_adaptor'] && save['graph_adaptor'].illustrator.lr ? 'lr' : 'td'); // layout direction of the theme
  cpee_xml = new XMLSerializer().serializeToString(root);

  const form_data = new FormData();
  const blob = new Blob([cpee_xml], { type: "text/xml" });
  form_data.append("dslx", blob);

  return $.ajax({
    type: "PUT",
    url: url + "/properties/dslx/",
    contentType: false,
    processData: false,
    data: form_data,
    error: report_model_failure
  });
} //}}}

function send_expositions(interaction,expositions) { //{{{
  if (expositions.length == 0) { return; }
  const form_data = new FormData();
  // 18510501 dont change status
  form_data.append("status", new Blob(['<status xmlns="http://cpee.org/ns/properties/2.0"><id>18510501</id><message></message></status>'], { type: "text/xml" }));
  for (const [info,body] of expositions) {
    form_data.append("exposition_info", new Blob([JSON.stringify(Object.assign({ 'interaction': interaction }, info))], { type: "application/json" }));
    form_data.append("exposition_body", new Blob([body === undefined || body === null ? '' : String(body)], { type: "text/plain" }));
  }
  return $.ajax({
    type: "PUT",
    url: url + "/properties/status/",
    contentType: false,
    processData: false,
    data: form_data
  });
} //}}}

function empty_model(){ //{{{
  details_leave(false);
  send_expositions(create_interaction_uuid(),[[{ 'type': 'Reset', 'lifecycle': 'result', 'artefact': 'Message' },'Everything empty.']]);
  set_cpee_model('<description xmlns="http://cpee.org/ns/description/1.0" xmlns:a="http://cpee.org/ns/annotation/1.0"/>');
  $('#dat_details').empty();
} //}}}

function load_last_model_before_generation() { //{{{
  return set_cpee_model(last_model_before_generation === undefined ? save['dslx'] : last_model_before_generation);
} //}}}

function load_file_content(files) { //{{{
  if (typeof window.FileReader !== 'function') {
    console.log('FileReader not yet supported');
    return;
  }
  var reader = new FileReader();
  reader.onload = function(){
    ui.clean();
    add_prompt($('#prompt'),reader.result);
  }
  reader.onerror = function(){ console.log("reader error"); }
  reader.onabort = function(){ console.log("reader abort"); }
  reader.readAsText(files[0]);
} //}}}

function create(prompt,llms,generation,mode) {
  ui.clean();

  // Imagine I want to implement a smart home system to control the lights in
  // the dining room.  Depending on the current lighting conditions, the
  // system would automatically adjust the brightness—either increasing or
  // reducing it as needed—and turn the lights off completely at night.

  let input = prompt[0].innerText.replace(/ /g,' ');
  if (input.trim() === '') { return; }
  prompt.empty();
  ui.input(llms,input);
  let myllm = llms.find(":selected").val();
  let prompt_type = mode.find(":selected").val();
  let gen = generation.find(":selected").val();
  if (myllm === undefined){ myllm = default_llm; }

  if ($X(save['dslx']).get(0).childElementCount == 0) {
    prompt_type = 'generate_' + prompt_type;
  } else {
    prompt_type = 'adapt_' + prompt_type;
    // always use adapt_endpoints when in dataflow mode
    if (gen == 'dataflow') { prompt_type = 'adapt_endpoints'; }
  }

  let tokens = no_tokens();
  let interaction = create_interaction_uuid();
  send_expositions(interaction,[
    [{ 'type': 'Intent Handling', 'lifecycle': 'start', 'artefact': 'Message', 'llm': myllm }, 'User intent analysis'],
    [{ 'type': 'Intent Handling', 'lifecycle': 'input', 'artefact': 'User Input' }, input]
  ]);
  ui.querying(llms,'analyses user intent');

  let documents = save['documents'] ? save['documents'].save_object() : {};
  let history_promise = (typeof($('body').attr('current-document-store')) != "undefined" && documents && ('chat_history' in documents))
    ? do_parameters_get_document_exec('chat_history',10)
    : $.Deferred().resolve([]).promise();

  history_promise.then(function(history){
    let messages = JSON.stringify(history);
    call_llm_service_intent(input,myllm,llms,save['dslx'],messages,documents,interaction).done((piped,itokens) => {
      tokens = itokens;
      if (piped !== null) {
        ui.querying(llms,'creates model');
        send_expositions(interaction,[[{ 'type': 'Model Generation', 'lifecycle': 'start', 'artefact': 'Message', 'llm': myllm }, (prompt_type.startsWith('generate_') ? 'Create' : 'Adapt') + ' model']]);
        call_llm_service_model(save['dslx'],piped,myllm,prompt_type).done((data,mtokens) => {
          tokens = add_tokens(tokens,mtokens);
          send_expositions(interaction,[
            [{ 'type': 'Model Generation', 'lifecycle': 'input', 'artefact': 'CPEE Tree' }, data.input_cpee],
            [{ 'type': 'Model Generation', 'lifecycle': 'input', 'artefact': 'User Input' }, data.user_input],
            [{ 'type': 'Model Generation', 'lifecycle': 'input', 'artefact': 'Mermaid' }, data.input_intermediate],
            [{ 'type': 'Model Generation', 'lifecycle': 'result', 'artefact': 'Tokens', 'llm': data.used_llm }, JSON.stringify(mtokens)],
            [{ 'type': 'Model Generation', 'lifecycle': 'result', 'artefact': 'Mermaid', 'llm': data.used_llm }, data.output_intermediate],
            [{ 'type': 'Model Generation', 'lifecycle': 'result', 'artefact': 'CPEE Tree', 'llm': data.used_llm }, prompt_type == 'adapt_endpoints' ? $('> dslx > description',$X(data.output_cpee)).serializePrettyXML() : data.output_cpee]
          ]);
          if (prompt_type == 'adapt_endpoints') {
            let testset = $X(data.output_cpee); //{{{
            let model = $('> dslx > description',testset);
            let endpoints = $('> endpoints',testset);
            send_expositions(interaction,[[{ 'type': 'Model Generation', 'lifecycle': 'result', 'artefact': 'Endpoints', 'llm': data.used_llm }, endpoints.serializePrettyXML()]]);
            $.ajax({
              type: "PATCH",
              url: url + "/properties/endpoints/",
              contentType: 'text/xml',
              headers: {
                'Content-ID': 'endpoints',
                'CPEE-Event-Source': myid
              },
              data: endpoints.serializePrettyXML()
            });

            last_model_before_generation = save['dslx'];
            set_cpee_model(model.serializePrettyXML());

            let summary = diff_summary(last_model_before_generation,model);
            ui.success(llms,with_tokens(summary,tokens));
          } else {
            if (gen == "dataflow") {
              ui.querying(llms,'selects endpoints and calculates dataflow'); //{{{
              send_expositions(interaction,[[{ 'type': 'Dataflow', 'lifecycle': 'start', 'artefact': 'Message', 'llm': myllm }, 'Select endpoints and calculate dataflow']]);
              call_llm_service_dataflow($X(data.output_cpee).serializePrettyXML(),input,myllm).done((data,dtokens) => {
                tokens = add_tokens(tokens,dtokens);
                let url = $('body').attr('current-instance');
                $.ajax({
                  type: "PATCH",
                  url: url + "/properties/endpoints/",
                  contentType: 'text/xml',
                  headers: {
                    'Content-ID': 'endpoints',
                    'CPEE-Event-Source': myid
                  },
                  data: data.endpoints
                });

                ui.querying(llms,'validates dataflow');
                send_expositions(interaction,[
                  [{ 'type': 'Dataflow', 'lifecycle': 'result', 'artefact': 'Tokens', 'llm': data.used_llm }, JSON.stringify(dtokens)],
                  [{ 'type': 'Dataflow', 'lifecycle': 'result', 'artefact': 'LLM Text', 'llm': data.used_llm }, data.dataflow],
                  [{ 'type': 'Dataflow', 'lifecycle': 'result', 'artefact': 'Endpoints', 'llm': data.used_llm }, data.endpoints],
                  [{ 'type': 'Dataflow', 'lifecycle': 'intermediate', 'artefact': 'CPEE Tree', 'llm': data.used_llm }, $X(data.output_cpee).serializePrettyXML()],
                  [{ 'type': 'Validation', 'lifecycle': 'start', 'artefact': 'Message', 'llm': myllm }, 'Validate dataflow']
                ]);
                call_llm_service_validation($X(data.output_cpee).serializePrettyXML(),myllm).done((data,vtokens) => {
                  tokens = add_tokens(tokens,vtokens);
                  // for undo button
                  last_model_before_generation = save['dslx'];
                  set_cpee_model($X(data.output_cpee).serializePrettyXML());
                  let summary = diff_summary(last_model_before_generation,data.output_cpee);
                  ui.success(llms,with_tokens(summary,tokens));
                  send_expositions(interaction,[
                    [{ 'type': 'Validation', 'lifecycle': 'result', 'artefact': 'Tokens', 'llm': myllm }, JSON.stringify(vtokens)],
                    [{ 'type': 'Validation', 'lifecycle': 'result', 'artefact': 'CPEE Tree', 'llm': myllm }, $X(data.output_cpee).serializePrettyXML()],
                  ]);
                })
                .fail((xhr) => {
                  tokens = add_tokens(tokens,used_tokens(xhr));
                  ui.error(llms,with_tokens(xhr_error(xhr),tokens));
                  send_expositions(interaction,[
                    [{ 'type': 'Validation', 'lifecycle': 'failed', 'artefact': 'Tokens', 'llm': myllm }, JSON.stringify(used_tokens(xhr))],
                    [{ 'type': 'Validation', 'lifecycle': 'failed', 'artefact': 'Message', 'llm': myllm }, xhr_error(xhr)]
                  ]);
                });

              })
              .fail((xhr) => {
                tokens = add_tokens(tokens,used_tokens(xhr));
                ui.error(llms,with_tokens(xhr_error(xhr),tokens));
                send_expositions(interaction,[
                  [{ 'type': 'Dataflow', 'lifecycle': 'failed', 'artefact': 'Tokens', 'llm': myllm }, JSON.stringify(used_tokens(xhr))],
                  [{ 'type': 'Dataflow', 'lifecycle': 'failed', 'artefact': 'Message', 'llm': myllm }, xhr_error(xhr)]
                ]);
              }); //}}}
            } else if (gen == "model") {
              last_model_before_generation = save['dslx']; //{{{
              set_cpee_model(data.output_cpee);
              let summary = diff_summary(last_model_before_generation,data.output_cpee);
              ui.success(llms,with_tokens(summary,tokens));
              send_expositions(interaction,[[{ 'type': 'Model Generation', 'lifecycle': 'result', 'artefact': 'Change Summary' }, summary]]); //}}}
            } else {
              ui.success(llms,with_tokens("Successfully done nothing",tokens));
              send_expositions(interaction,[[{ 'type': 'Model Generation', 'lifecycle': 'result', 'artefact': 'Message' }, "Successfully done nothing"]]);
            }
          }
        })
        .fail((xhr) => {
          tokens = add_tokens(tokens,used_tokens(xhr));
          ui.error(llms,with_tokens(xhr_error(xhr),tokens));
          send_expositions(interaction,[
            [{ 'type': 'Model Generation', 'lifecycle': 'failed', 'artefact': 'Tokens', 'llm': myllm }, JSON.stringify(used_tokens(xhr))],
            [{ 'type': 'Model Generation', 'lifecycle': 'failed', 'artefact': 'Message', 'llm': myllm }, xhr_error(xhr)]
          ]);
        });
      }
    }).fail((xhr,itokens) => {
      tokens = itokens || no_tokens();
      ui.error(llms,with_tokens(xhr_error(xhr),tokens));
      send_expositions(interaction,[[{ 'type': 'Intent Handling', 'lifecycle': 'failed', 'artefact': 'Message', 'llm': myllm }, xhr_error(xhr)]]);
    });
  });
}

$(document).ready(async function() { //{{{
  let llm_inactive = await $.get('css/llm_inactive.svg', 'xml').then(function(data) { return $(data.documentElement); });
  let llm_active = await $.get('css/llm_active.svg', 'xml').then(function(data) { return $(data.documentElement); });

  let mode_inactive = await $.get('css/mode_inactive.svg', 'xml').then(function(data) { return $(data.documentElement); });
  let mode_active = await $.get('css/mode_active.svg', 'xml').then(function(data) { return $(data.documentElement); });

  $(document).on('keydown','#prompt',function(e){
    ui.clean();
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      create($('#prompt'),$('#llms'),$('#generation'),$('#mode'));
    }
  });
  $(document).on('click','#prompt_submit_button',function(e){
    create($('#prompt'),$('#llms'),$('#generation'),$('#mode'));
  });
  $(document).on('click','#prompt_reset_button',function(e){
    ui.clean();
    empty_model();
  });
  $(document).on('click','#generate_itext_button',function(e){
    ui.clean();
    ui.querying($('#llms'),'thinks');
    let interaction = create_interaction_uuid();
    send_expositions(interaction,[[{ 'type': 'LLM Text', 'lifecycle': 'start', 'artefact': 'Message', 'llm': $('#llms').find(":selected").val() || default_llm }, 'Create text description of the CPEE-Tree (file)']]);
    call_llm_text_service($('#prompt'),$('#llms'),'file',interaction);
  });
  $(document).on('click','#generate_text_button',function(e){
    ui.clean();
    ui.querying($('#llms'),'thinks');
    let interaction = create_interaction_uuid();
    send_expositions(interaction,[[{ 'type': 'LLM Text', 'lifecycle': 'start', 'artefact': 'Message', 'llm': $('#llms').find(":selected").val() || default_llm }, 'Create text description of the CPEE-Tree (prompt)']]);
    call_llm_text_service($('#prompt'),$('#llms'),'show',interaction);
  });
  $(document).on('click','#prompt_undo_button',function(e){
    ui.clean();
    ui.input($('#llms'),'Undo');
    ui.querying($('#llms'),'thinks');
    let interaction = create_interaction_uuid();
    send_expositions(interaction,[[{ 'type': 'Undo', 'lifecycle': 'start', 'artefact': 'Message' }, 'Restore previous CPEE-Tree']]);
    load_last_model_before_generation().done(() => {
      ui.success($('#llms'),'Previous model restored.');
      send_expositions(interaction,[[{ 'type': 'Undo', 'lifecycle': 'result', 'artefact': 'Message' }, 'Previous CPEE-Tree restored.']]);
    }).fail((xhr) => {
      ui.error($('#llms'),xhr_error(xhr));
      send_expositions(interaction,[[{ 'type': 'Undo', 'lifecycle': 'failed', 'artefact': 'Message' }, xhr_error(xhr)]]);
    });
  });
  $(document).on('click','#prompt_attach_button',function(e){
    document.getElementById('loadtxt').click();
  });
  $(document).on('click','#prompt_prop_button',function(e){
    var menu = new CustomMenu(e);

    var mode_entries = [];
    $('#mode.active option').each(function(){
      mode_entries.push({
        label: $(this).text(),
        menu_icon: $(this).is(':selected') ? mode_active : mode_inactive,
        function_call: function(val){
          $('#mode').val(val);
          $('#mode option').removeAttr('selected');
          $('#mode option[value="' + val + '"]').attr('selected', 'selected');
        },
        params: [$(this).val()]
      });
    });

    var llm_entries = [];
    $('#llms.active option').each(function(){
      llm_entries.push({
        label: $(this).text(),
        menu_icon: $(this).is(':selected') ? llm_active : llm_inactive,
        function_call: function(val){
          $('#llms').val(val);
          $('#llms option').removeAttr('selected');
          $('#llms option[value="' + val + '"]').attr('selected', 'selected');
        },
        params: [$(this).val()]
      });
    });

    let res = {};
    if (mode_entries.length > 0) {
      res['Models'] = mode_entries;
    }
    if (llm_entries.length > 0) {
      res['LLMs'] = llm_entries;
    }

    menu.contextmenu(res);
  });
  $("#loadtxt").change(function(e){
    let files = document.getElementById('loadtxt').files;
    load_file_content(files);
  });
  $(document).on('paste','#prompt',function(e){
    e.preventDefault();
    let cd = e.originalEvent.clipboardData;
    if (cd) {
      document.execCommand('insertText', false, cd.getData('text/plain'));
    }
  });
  $(document).on('drop','#prompt',function(e){
    e.preventDefault();
    e.stopPropagation();
    let dt = e.originalEvent.dataTransfer;
    if (dt.files && dt.files.length > 0) {
      load_file_content(dt.files);
    } else {
      let content = dt.getData('text/plain');
      if (content) {
        let sel = window.getSelection();
        if (sel.rangeCount == 0 || !this.contains(sel.anchorNode)) {
          this.focus();
          let range = document.createRange();
          range.selectNodeContents(this);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        document.execCommand('insertText', false, content);
      }
    }
  });

  document.addEventListener('documents:loaded', function (e) {
    ui.init();
  }, { capture: false, once: true } );
}); //}}}
