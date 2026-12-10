// Simple coloring pages, ported from Aura's Color Duo.
const ART_LINE = '#2b2620';
const artPart = (id, shape) => shape.replace(/^<(\w+)/, `<$1 data-r="${id}"`);
const artCloud = (id, x, y) => artPart(id, `<path d="M${x - 34} ${y + 12} a14 14 0 0 1 8 -26 a18 18 0 0 1 32 -6 a15 15 0 0 1 26 12 a12 12 0 0 1 -2 20 Z"/>`);
const artPetals = (prefix, n, cx, cy, dist, rx, ry, start = 0) => Array.from({ length: n }, (_, i) =>
  artPart(prefix + i, `<ellipse cx="${cx}" cy="${cy - dist}" rx="${rx}" ry="${ry}" transform="rotate(${start + i * 360 / n} ${cx} ${cy})"/>`)).join('');
export const ART_PAGES = {
  flower: { name: 'Flower', svg: [
    artPart('sky', '<rect x="0" y="0" width="300" height="232"/>'), artPart('ground', '<rect x="0" y="232" width="300" height="68"/>'),
    artPart('sun', '<circle cx="254" cy="46" r="22"/>'), artCloud('cloud', 70, 48),
    artPart('stem', '<rect x="145" y="140" width="10" height="100" rx="4"/>'),
    artPart('leafa', '<path d="M150 210 Q118 182 100 204 Q124 226 150 210 Z"/>'), artPart('leafb', '<path d="M150 186 Q182 158 200 180 Q176 202 150 186 Z"/>'),
    artPetals('p', 6, 150, 110, 32, 17, 28), artPart('mid', '<circle cx="150" cy="110" r="19"/>'),
    '<path d="M40 232 V198 M260 232 V198" fill="none"/>',
    artPart('tulip', '<path d="M28 176 Q30 200 40 200 Q50 200 52 176 L46 184 L40 172 L34 184 Z"/>'),
    artPart('bud', '<circle cx="260" cy="188" r="11"/>'),
  ].join('') },
  house: { name: 'House', svg: [
    artPart('sky', '<rect x="0" y="0" width="300" height="222"/>'), artPart('grass', '<rect x="0" y="222" width="300" height="78"/>'),
    artPart('sun', '<circle cx="42" cy="44" r="20"/>'), artCloud('cloud', 150, 40),
    artPart('chim', '<rect x="172" y="74" width="18" height="40"/>'),
    artPart('wall', '<rect x="70" y="130" width="140" height="94"/>'), artPart('roof', '<polygon points="58,134 140,70 222,134"/>'),
    artPart('door', '<rect x="125" y="172" width="30" height="52" rx="3"/>'),
    artPart('wina', '<rect x="84" y="148" width="30" height="28"/>'), artPart('winb', '<rect x="166" y="148" width="30" height="28"/>'),
    artPart('path', '<polygon points="125,224 155,224 172,300 108,300"/>'),
    artPart('trunk', '<rect x="240" y="168" width="14" height="56"/>'), artPart('treetop', '<circle cx="247" cy="148" r="30"/>'),
  ].join('') },
  ocean: { name: 'Ocean', svg: [
    artPart('water', '<rect x="0" y="0" width="300" height="300"/>'), artPart('sand', '<path d="M0 252 Q75 236 150 252 T300 252 V300 H0 Z"/>'),
    artPart('weeda', '<path d="M36 258 Q22 222 36 192 Q50 160 36 128 L48 128 Q62 160 48 192 Q34 222 50 258 Z"/>'),
    artPart('weedb', '<path d="M256 258 Q242 228 256 202 Q270 176 256 150 L268 150 Q282 176 268 202 Q254 228 270 258 Z"/>'),
    artPart('tail', '<polygon points="192,130 240,98 240,162"/>'), artPart('fin', '<path d="M126 96 Q146 66 168 98 Z"/>'),
    artPart('body', '<ellipse cx="140" cy="130" rx="60" ry="38"/>'), artPart('stripe', '<path d="M148 93 Q160 130 148 167 L164 165 Q176 130 164 95 Z"/>'),
    artPart('eye', '<circle cx="106" cy="122" r="8"/>'),
    artPart('bba', '<circle cx="74" cy="80" r="9"/>'), artPart('bbb', '<circle cx="62" cy="54" r="6"/>'), artPart('bbc', '<circle cx="74" cy="32" r="4"/>'),
    artPart('star', '<polygon points="214,262 219,272 230,273 222,280 224,291 214,285 204,291 206,280 198,273 209,272"/>'),
  ].join('') },
};
