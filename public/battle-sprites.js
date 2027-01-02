// Small cut-paper actors. Geometry and palettes are local, server data selects parts.
const ink = '#161d20', gold = '#f4c983', steel = '#c5d9d8', shade = '#52676a';
function svgKit(doc, box) {
  const node = (tag, attrs, parent) => {
    const n = doc.createElementNS ? doc.createElementNS('http://www.w3.org/2000/svg', tag) : doc.createElement(tag);
    for (const [key, v] of Object.entries(attrs)) n.setAttribute(key, v);
    parent?.appendChild(n);
    return n;
  };
  const svg = node('svg', { viewBox: box, 'aria-hidden': true, stroke: ink, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
  let group = svg;
  return {
    svg,
    layer(cls, transform = '') { group = node('g', { class: cls, transform }, svg); },
    fill(d, fill, stroke = ink, width = 2) { node('path', { d, fill, stroke, 'stroke-width': width }, group); },
    line(d, stroke = ink, width = 2) { node('path', { d, fill: 'none', stroke, 'stroke-width': width }, group); },
    dot(cx, cy, r, fill) { node('circle', { cx, cy, r, fill, stroke: 'none' }, group); },
  };
}

function adventurer({ layer, fill, dot, line }, hero, bandit) {
  const { race, weapon, helmet, shield, armor } = hero;
  const skin = race === 'orc' ? '#8caa73' : '#f0b987';
  const fabric = bandit ? '#9d422a' : race === 'elf' ? '#438465' : '#296363';
  const metal = armor ? '#93afb4' : '#885d42';
  const size = race === 'dwarf' ? .87 : race === 'halfling' ? .78 : 1;
  const pose = (bandit ? 'translate(180 0) scale(-1 1) ' : '') + `translate(0 ${151 * (1 - size)}) scale(1 ${size})`;
  layer('bt-cloak', pose);
  fill('M79 62Q48 61 45 81L12 125 42 120 32 135 83 121Z', fabric);
  fill('M64 77L33 116 54 107 45 126 76 115Z', '#132e32', 'none');
  line('M49 86L24 119 42 115', gold, 1.5);
  layer('bt-boots', pose);
  fill('M60 101L53 122 38 141 37 150H65L64 144 59 140 87 111M84 106L105 125 107 145 110 150H136L131 143 122 139 119 118 103 100Z', '#503827');
  fill('M47 125L65 133 58 141 40 135ZM101 122L120 118 122 138 106 140Z', shade);
  line('M46 128L60 134M105 125L118 122', gold);
  layer('bt-torso', pose);
  fill('M61 67Q77 55 96 64L110 84 99 98 112 111 90 117 81 107 76 119 51 113 63 93Z', metal);
  fill('M90 69L102 82 95 92 75 92 68 77Z', armor ? steel : '#b7854e');
  fill('M66 92L99 89 100 97 63 101Z', '#382c22');
  fill('M84 91H94V98H84Z', gold);
  fill('M61 64L103 59 98 74 80 81 57 74Z', bandit ? '#3b2425' : fabric);
  line('M62 70L81 77 97 70', gold, 1.8);
  fill('M71 43L97 33 106 45 103 51 109 56 103 59 100 66 82 65 67 55Z', skin);
  fill('M62 59Q47 17 85 19Q104 19 110 40L91 38 80 50 81 61Z', fabric);
  fill('M63 40L65 53 77 58 75 46 89 34 106 37 94 28 75 30Z', '#182f32', 'none');
  line('M66 52Q76 31 106 38', gold);
  if (helmet) {
    fill('M56 49Q58 10 91 20L111 39 93 39 92 57 81 60 81 42Z', shade);
    fill('M71 24L90 22 106 36 94 35Z', steel);
    line('M60 45L107 37M87 24L97 36', gold);
  }
  line('M93 46L101 48', ink, 3);
  dot(99, 50, 1.9, ink);
  if (race === 'elf') fill('M82 47L53 40 75 57Z', skin);
  if (race === 'dwarf') fill('M79 52L91 59 105 57 102 74 96 71 90 82 79 71Z', '#ad522a');
  if (race === 'orc') fill('M97 65L96 54 103 63Z', '#ffebca');
  if (bandit) fill('M78 55L104 53 102 68 88 73Z', '#372223');
  layer('bt-arm', pose);
  fill('M75 75L96 88 113 79 119 91 94 103 69 91Z', metal);
  fill('M89 85L104 80 110 95 95 101Z', shade);
  const key = weapon || '';
  if (/bow|sling|arbalest/.test(key)) {
    line('M111 38L100 86 122 131', '#eee6d5', 1.5);
    line('M111 38Q155 74 122 131', ink, 7);
    line('M111 38Q155 74 122 131', gold, 3);
    line('M95 88L161 80', '#eed8ae', 3);
    fill('M155 76L173 78 156 85Z', steel);
    if (/crossbow|arbalest/.test(key)) line('M88 93L148 86', '#724c2b', 6);
  } else if (/spear|pitchfork|halberd|wolfsbane/.test(key)) {
    line('M59 135L151 51', ink, 7);
    line('M59 135L151 51', '#bb8f5e', 3);
    fill('M142 55L175 29 152 63 143 64Z', steel);
    if (key === 'halberd') fill('M133 64L127 43 153 39 146 54Z', shade);
  } else if (/axe|hammer|pick|mace|club|maul|flail/.test(key)) {
    line('M103 110L144 33', ink, 9);
    line('M103 110L144 33', '#bd8345', 4);
    fill('M125 21L166 39 159 56 120 38Z', shade);
    if (/axe/.test(key)) fill('M136 44L156 37 166 29Q180 51 149 70L146 56Z', steel);
    line('M126 24L165 41', steel, 3);
  } else if (key) {
    const short = /dagger|knife|dirk/.test(key);
    line('M106 108L125 70', '#472b1a', 8);
    fill(short ? 'M120 71L147 38 134 79Z' : 'M120 71L149 15 163 7 161 24 134 79Z', steel);
    fill(short ? 'M127 73L147 38 134 79Z' : 'M127 73L163 7 161 24 134 79Z', shade, 'none');
    fill('M109 61L145 78 148 87 108 68Z', gold);
    dot(127, 74, 3, '#39827d');
  }
  fill('M108 80L119 77 126 82 124 92 114 94Z', skin);
  layer('bt-shield', pose);
  fill('M53 83Q55 63 73 69L84 80 77 89Z', shade);
  line('M56 80Q61 63 77 76', gold);
  if (shield) {
    fill('M46 81L67 74 88 82 86 106 66 127 44 109Z', fabric, gold, 3);
    fill('M65 82L80 87 79 104 65 118Z', '#162c31');
    fill('M66 85L72 98 66 111 59 98Z', gold);
  }
}

function foeArt(kit, kind) {
  const { layer, fill, line, dot } = kit;
  if (kind === 'gang') return adventurer(kit, { weapon: 'axe' }, true);
  const ice = /frost|direwolf/.test(kind);
  const hide = ice ? '#7997a0' : /ash/.test(kind) ? '#463834' : /mire|bog|basilisk/.test(kind) ? '#4f795f' : '#78503a';
  const eye = ice ? '#bcffff' : '#ffb944';
  layer('bt-beast');
  if (kind === 'spider') {
    for (let i = 0; i < 4; i++) {
      const x = 18 + i * 14, y = 66 - i * 12;
      line(`M86 97L${x} ${y} ${x - 13} ${139 + i * 3}M89 100L${169 - x} ${y} ${183 - x} ${143 + i * 2}`, ink, 8);
      line(`M86 94L${x} ${y} ${x - 6} 104M89 98L${169 - x} ${y} ${176 - x} 103`, '#a66840', 2);
    }
    fill('M85 104C51 78 90 32 135 54Q160 92 115 110Z', '#372730');
    fill('M100 72L122 60 113 80 124 88 102 87Z', '#de6647');
    fill('M39 103Q54 65 91 83L103 111 85 126 56 124Z', '#393637');
    fill('M43 110L64 120 52 139ZM77 116L89 118 70 139Z', steel);
    for (const x of [51,63,75,87]) dot(x, 101, 4, eye);
  } else if (/mireeel|serpent|basilisk/.test(kind)) {
    fill('M30 132Q53 96 119 110Q162 120 164 76Q194 161 86 148Q34 151 30 132Z', hide);
    fill('M59 122C127 85 46 88 57 38Q112 8 124 78L141 73 126 100 142 122 113 135Z', hide);
    line('M72 55Q128 111 81 126', '#d2a466', 12);
    line('M80 79L99 68M89 96L110 94M91 114L109 121', ink);
    fill('M9 70L38 39 92 26 78 54 41 74 12 82Z', hide);
    fill('M21 80L31 79 26 98Z', steel);
    dot(40, 55, 4, eye);
    line('M11 84L4 93', '#ea6c52', 3);
  } else if (/cavebats|corvids|wyvern/.test(kind)) {
    layer('bt-wing');
    fill('M92 86L125 27 178 5 151 43 173 77 148 66 132 87 125 68 107 99Z M78 90L66 36 6 13 32 47 9 71 50 64 60 89Z', '#3e4849');
    line('M95 86L125 38 165 16M127 41L144 59M80 88L60 45 22 25', '#ae8e6e', 3);
    layer('bt-beast');
    fill('M78 66Q127 75 110 115Q147 153 169 117Q158 162 94 132L66 96Z', '#514a41');
    fill('M91 74L98 46 68 64 47 63 30 83 54 79 48 91 86 94Z', '#313334');
    if (kind === 'corvids') fill('M52 70L20 80 42 85 58 80Z', gold);
    if (kind === 'cavebats') fill('M56 65L44 35 69 57Z', hide);
    dot(58, 72, 4, eye);
    line('M79 108L61 129 51 127M93 114L78 139 65 136', gold, 4);
  } else if (/ghoul|bonefoot|corpse|wraith|giant|troll|warden|knight|lord/.test(kind)) {
    const giant = /giant|troll|warden/.test(kind);
    const flesh = giant ? '#75836c' : ice ? '#89b9c5' : '#d6c49e';
    fill('M68 94L41 138 25 148 64 148 85 115 109 145 136 150 125 98Z', '#3b4340');
    fill('M73 41L132 50 163 143 130 127 117 134 74 99 37 128 56 76Z', hide);
    fill('M54 54Q73 20 123 49L135 74 119 86 117 109 54 103Z', giant ? flesh : shade);
    line('M60 65L86 82 114 58M70 84L90 94 115 78', gold, 3);
    fill('M42 43L61 19 88 31 85 46 68 65 47 57Z', flesh);
    fill('M47 40L59 42 56 49 45 48ZM64 44L80 40 71 51 65 49Z', ink);
    dot(51, 45, 2, eye);dot(70, 46, 2, eye);
    line('M51 54L65 56', ink, 3);
    if (/lord|knight/.test(kind)) fill('M40 31L34 9 53 23 62 5 71 23 92 14 85 33Z', gold);
    layer('bt-arm');
    fill('M120 54L146 72 132 102 71 118 58 105 102 82Z', flesh);
    if (giant) fill('M68 125L33 75 15 83 3 54 25 35 49 52 44 70 76 122Z', '#845434');
    else fill('M74 128L10 57 12 82 65 127Z', steel);
  } else if (kind === 'boar') {
    fill('M57 119L43 148 64 148 82 119 132 139 128 148 149 148 144 106Z', '#362a27');
    line('M151 82Q182 51 158 46Q144 52 172 62', hide, 5);
    fill('M33 81L46 56 42 48 62 51 57 39 83 42 78 33 111 44Q158 48 159 91L152 115 135 129 130 149 110 149 115 118 91 122 72 118 58 149 37 149 46 116Z', hide);
    fill('M76 54L95 81 86 75 101 106 133 96 114 123 82 117 58 141 54 122Z', '#422f28', 'none');
    line('M74 49L97 58 92 49 121 59M133 63L144 76', '#b58957', 3);
    layer('bt-maw');
    fill('M5 106L25 98 37 71 57 66 78 48 75 82 90 105 76 101 70 117 36 133 11 126Z', hide);
    fill('M7 103L22 104 21 125 10 128Z', '#b88166');
    fill('M59 73L72 59 68 80Z', '#422f28');
    dot(13, 114, 3, ink);
    fill('M28 115Q52 121 61 97Q62 128 29 127Z', '#ffebc4');
    line('M37 88L52 83', ink, 5);
    dot(45, 88, 3, eye);
  } else {
    const mammoth = /mammoth|frosttusk/.test(kind);
    const heavy = mammoth || /bear|behemoth/.test(kind);
    const fur = /hound|wolves|lynx|rats/.test(kind) ? '#52585a' : hide;
    layer('bt-beast', heavy ? 'translate(0 -28) scale(1 1.18)' : '');
    fill('M67 99L78 125 61 143 85 143 95 114 141 146 160 144 142 104Z', '#302925');
    fill('M132 90Q160 67 173 57L164 88 174 83Q156 109 132 104Z', fur);
    fill('M30 83L67 47 106 66 139 60 153 90 139 123 148 146 118 146 124 136 107 110 77 112 49 147 21 147 31 136 50 99Z', fur);
    fill('M60 90L90 97 110 90 129 114 118 110 125 126 105 112 75 111 44 141 31 139Z', '#322c29', 'none');
    line('M69 50L100 68 131 63', '#c19969', 3);
    layer('bt-maw', heavy ? 'translate(0 -28) scale(1 1.18)' : '');
    fill('M16 83L28 64 26 39 48 57 76 36 70 62 85 81 74 80 77 98 58 91 41 109 14 101 30 95 7 94Z', fur);
    fill('M13 88L33 83 61 93 33 96 9 96Z', '#a88c70', 'none');
    line('M24 92L44 90 27 99', ink, 4);
    fill('M20 94L26 94 21 101ZM34 91L40 91 35 99Z', steel, ink, .7);
    fill('M26 71L46 67 34 77Z', ink);
    dot(33, 72, 3, eye);dot(11, 89, 5, ink);
    if (mammoth) fill('M26 84L7 90Q28 127 7 133Q42 144 26 84Z', fur);
    if (mammoth) fill('M39 92Q13 103 4 76Q7 117 37 102Z', '#ffebc4');
    if (kind === 'stag') line('M54 59L44 27 23 17M45 30L60 14M59 59L80 33 78 13M79 35L99 23', gold, 5);
    if (/bear|rats/.test(kind)) {dot(62, 54, 13, ink);dot(62, 54, 9, fur);}
    if (ice) fill('M57 66L84 43 72 71 90 67 68 86Z', '#c8e3e3');
    if (kind === 'ashhound') line('M47 69L60 77 52 87', '#fc7949', 3);
  }
}

export function fighter(doc, hero, enemy) {
  const kit = svgKit(doc, '0 0 180 158');
  if (enemy) foeArt(kit, enemy);
  else adventurer(kit, hero, false);
  return kit.svg;
}

export function potion(doc, key) {
  const {svg, line, fill} = svgKit(doc, '0 0 28 34');
  const color = ({fury_draught:'#f6a14a', ward_oil:'#76bbdd', fire_flask:'#f96735'})[key] || '#eb6861';
  fill('M10 4H18V11Q33 26 19 31H9Q-5 26 10 11Z', '#243235', steel, 1.5);
  fill('M8 17Q13 21 20 17Q28 30 14 30Q0 30 8 17Z', color, 'none');
  line('M9 5H19', gold, 4);
  line('M8 20L7 24', '#fff6d6', 2);
  return svg;
}
