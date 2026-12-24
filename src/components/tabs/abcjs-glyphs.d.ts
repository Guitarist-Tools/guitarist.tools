declare module 'abcjs/src/write/creation/glyphs.js' {
  const glyphs: {
    getPathForSymbol(x: number, y: number, symbol: string, scaleX: number, scaleY: number):
      Array<Array<string | number>> | null;
    getSymbolWidth(symbol: string): number;
  };
  export default glyphs;
}
