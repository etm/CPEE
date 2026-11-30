var details_updated = new Event("details:updated", {"bubbles":true, "cancelable":false});
var details_timer;

$(document).ready(function() {
  document.addEventListener('click',function(e){
    if (e.button != 0 || e.ctrlKey || e.metaKey || e.shiftKey) { return; }
    if ($('#tabnodedetails').length > 0 && $(e.target).closest('#graphgrid [element-id]').length > 0) {
      uidash_activate_tab('#tabnodedetails');
    }
  },true);
  $(document).on('input','#dat_details input, #dat_details textarea, #dat_details [contenteditable]',function(e){
    clearTimeout(details_timer);
    let details = save['details'];
    details_timer = setTimeout(() => {
      details_timer = undefined;
      // safety net, details_leave should have been called when details were emptied or replaced
      if (details === save['details'] && $('#dat_details').children().length > 0) { do_main_save(); }
    }, 5000);
  });
  // only for contenteditable divs
  $(document).on('keypress','#dat_details div[contenteditable]',function(e){
    if (e.keyCode == 13) {
      document.execCommand('insertLineBreak')
      e.preventDefault()
    }
  });
  $(document).on('relaxngui_remove', '#dat_details', function(e){
    details_leave(false);
    do_main_save();
  });
  $(document).on('relaxngui_move', '#dat_details', function(e){
    details_leave(false);
    do_main_save();
  });
  $(document).on('relaxngui_change', '#dat_details', function(e){
    details_leave(false);
    do_main_save();
  });
});

// call before details are emptied or replaced. a pending (not yet saved)
// change is saved when flush is true (same model stays), otherwise dropped
// (model is replaced, saving would overwrite the new one).
function details_leave(flush) { //{{{
  let pending = details_timer != undefined;
  clearTimeout(details_timer);
  details_timer = undefined;
  if (flush && pending && save['details'] && $('#dat_details').children().length > 0) {
    do_main_save();
  }
} //}}}

function do_main_save() { //{{{
  if (save['details'].has_changed()) {
    do_main_work(save['details_target'].svgid);
  }
} //}}}

function do_main_work(svgid) { //{{{
  var desc     = save['details_target'].model;
  var node     = desc.get_node_by_svg_id(svgid);
  var orignode = save['graph_adaptor'].illustrator.get_node_by_svg_id(svgid).parents('g.element[element-id]');
  var origtype = orignode.attr('element-type') + '_' + orignode.attr('element-endpoint');

  var url = $('body').attr('current-instance');

  var nnew;
  if (svgid != save['details_target'].svgid ) {
    let tn = desc.get_node_by_svg_id(svgid).get(0);
    let rng = desc.elements[$(tn).attr('svg-subtype')].clone();
    if (save['endpoints_cache'][$(tn).attr('endpoint')] && save['endpoints_cache'][$(tn).attr('endpoint')].schema) {
      let schema = save['endpoints_cache'][$(tn).attr('endpoint')].schema.documentElement;
      $(rng).find(' > element[name="parameters"] > element[name="arguments"]').replaceWith($(schema).clone());
    }
    if (save['endpoints_list'][$(tn).attr('endpoint')] && (!save['endpoints_list'][$(tn).attr('endpoint')].startsWith('http') || save['endpoints_list'][$(tn).attr('endpoint')].match(/^https?-/))) {
      $(rng).find(' > element[name="parameters"] > element[name="method"]').remove();
    }
    let rngw = new RelaxNGui(rng,$('#relaxngworker'),desc.context_eval);
    nnew = $(rngw.save().documentElement);
  } else {
    save['details'].set_checkpoint();
    nnew = $(save['details'].save().documentElement);
  }
  nnew.attr('svg-id',svgid);

  if ($('*[svg-id]',node).length > 0) {
    nnew.append(node.children().filter(function(){ return this.attributes['svg-id'] != undefined; }));
  }

  if (node[0].namespaceURI == nnew.attr('xmlns')) { // remove xmlns when it is the same as in the parent node
    nnew[0].removeAttribute('xmlns');
  }

  // copy all elements from different namespaces
  [...node[0].attributes].forEach(attr =>{
    if (attr && attr.namespaceURI && attr.namespaceURI != 'http://cpee.org/ns/description/1.0') {
      nnew[0].setAttributeNS(attr.namespaceURI,attr.nodeName,attr.nodeValue);
    }
  });

  node.replaceWith(nnew);

  var ttarget = manifestation.adaptor.illustrator.get_node_by_svg_id(svgid);
  var tnewnode = ttarget.parents('g.element[element-id]');
  var tnewtype = tnewnode.attr('element-type') + '_' + tnewnode.attr('element-endpoint');

  desc.redraw(function(graphrealization){
    var vtarget = manifestation.adaptor.illustrator.get_node_by_svg_id(svgid);
    if (vtarget.length > 0) {
      vtarget.parents('g.element[element-id]').addClass('selected');
    }
    manifestation.adaptor.illustrator.get_label_by_svg_id(svgid).addClass('selected');
    $('#graphgrid [element-id=' + svgid + ']').addClass('selected');


    var newnode = vtarget.parents('g.element[element-id]');
    var newtype = newnode.attr('element-type') + '_' + newnode.attr('element-endpoint');
    var g = dslx_with_change(save['dslx'], graphrealization.get_description());
    save['graph'] = $X(g);
    save['graph'].removeAttr('svg-id');
    save['graph'].removeAttr('svg-type');
    save['graph'].removeAttr('svg-subtype');
    save['graph'].removeAttr('svg-label');

    if (newtype != origtype) {
      manifestation.update_details(svgid);
      do_main_work(svgid);
    } else {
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
      format_instance_pos();

      document.dispatchEvent(graph_changed);

      ////////////////////////////
      // holy shit, f***in papercut. When blur/focusout from within relaxngui,
      // click on original target after graph was updated. tsvgid has to be
      // saved in mousedown because blur/focusout is between mousedown and click.
      ////////////////////////////
      if (save['details_target'].svgid != save['details_target'].tsvgid) {
        manifestation.adaptor.illustrator.get_label_by_svg_id(save['details_target'].tsvgid).trigger('click');
      }
    }

  });
} //}}}
