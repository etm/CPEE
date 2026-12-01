WFAdaptorManifestation = class extends WFAdaptorManifestationBase {
  constructor(adaptor) {
    super(adaptor);
    this.compact = true;
    this.label_rotation = 15;
    delete(this.elements.choose.illustrator.closing_symbol);
    this.elements.alternative.illustrator.noindent = true;
    this.elements.parallel_branch.illustrator.noindent = true;
    this.elements.parallel.illustrator.col_shift = function(node) {
      return $(node).children(':not(parallel_branch)').length == 0; // vertical (event based) parallels do not indent
    };
    this.elements.choose.illustrator.rotatelabel = true;
    this.elements.alternative.illustrator.rotatelabel = true;
    this.elements.critical.illustrator.rotatelabel = true;
    this.elements.wait_for_signal.illustrator.rotatelabel = true;
  }
}
