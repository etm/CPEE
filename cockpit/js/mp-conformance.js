function mp_conformance_editor(name, item) { //{{{
  let state = null;
  let timer;

  let load = function() {
    if (!save[name] || !save['attributes_raw']) {
      return;
    }
    let raw = save['attributes_raw'][name] || '';
    if (raw === state) {
      return;
    }
    state = raw;

    let entries = [];
    if (raw !== '') {
      try {
        entries = [].concat(JSON.parse(raw)[item] || []);
      } catch (e) {
        console.error(name + ' is not valid JSON:', e.message);
      }
    }
    let root = $X('<' + name + ' xmlns="http://cpee.org/ns/properties/2.0"/>');
    entries.forEach(function(entry) {
      let node = $X('<' + item + ' xmlns="http://cpee.org/ns/properties/2.0"/>');
      Object.entries(entry).forEach(function([key, value]) {
        let ele = $X('<' + key + ' xmlns="http://cpee.org/ns/properties/2.0"/>');
        ele.text(value);
        node.append(ele);
      });
      root.append(node);
    });
    save[name].content(root);
  };

  let store = function() {
    clearTimeout(timer);
    if (!save[name] || !save['attributes']) {
      return;
    }
    let json = save[name].save_json();
    if (json === state) {
      return;
    }
    let att = save['attributes'].save();
    let attributes = $(' > attributes', att);
    if (attributes.length === 0) {
      return;
    }
    let node = attributes.children(name);
    if (node.length === 0) {
      node = $X('<' + name + ' xmlns="http://cpee.org/ns/properties/2.0"/>');
      attributes.append(node);
    }
    node.text(json);
    state = json;
    save['attributes_raw'][name] = json;
    save['attributes'].content(att);
    do_parameters_save_part('attributes', $(att).serializePrettyXML());
  };

  $.ajax({
    type: "GET",
    url: "rngs/" + name + ".rng",
    dataType: "xml",
    success: function(rng) {
      save[name] = new RelaxNGui(rng, $('#dat_' + name));
      load();
    }
  });
  document.addEventListener('attributes:changed', load);
  $(document).on('input', '#dat_' + name + ' input, #dat_' + name + ' [contenteditable]', function() {
    clearTimeout(timer);
    timer = setTimeout(store, 2000);
  });
  $(document).on('relaxngui_remove relaxngui_move', '#dat_' + name, function() {
    store();
  });
} //}}}

function mp_conformance_new_buttons() { //{{{
  let buttons = $('#detailcolumn ui-content ui-area > button');

  buttons.click(function() {
    let area = $(this).parent();
    area.find('> div button.relaxngui_control').click();
    let inp = area.find('> div input');
    let cur = $(inp[inp.length-2]);
    if (cur.is('[readonly]')) { cur = $(inp[inp.length-1]); }
    cur.focus();
    area.find('> div').animate({ scrollTop: area.find('> div > div').height() }, "slow");
  });

  let reference = $('#areadataelements > button')[0];
  if (!reference) {
    return;
  }
  let sync = function() {
    buttons.prop('disabled', reference.disabled);
  };
  new MutationObserver(sync).observe(reference, { attributes: true, attributeFilter: ['disabled'] });
  sync();
} //}}}

$(document).ready(function() { //{{{
  mp_conformance_editor('intervals', 'interval');
  mp_conformance_editor('rules', 'rule');
  mp_conformance_new_buttons();
}); //}}}
