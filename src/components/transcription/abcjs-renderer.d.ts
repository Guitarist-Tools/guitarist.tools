// Use only abcjs's SVG renderer, without the editor, MIDI and audio engines.
declare module 'abcjs/src/api/abc_tunebook_svg.js' {
  import { renderAbc } from 'abcjs';
  export default renderAbc;
}
