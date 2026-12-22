// unshifted characters by physical row, starting at 1, Q, A and Z.
const digits = "1234567890-=";
const rows = [
  ["QWERTY", digits, "qwertyuiop[]", "asdfghjkl;'", "zxcvbnm,./"],
  ["Dvorak", "1234567890[]", "',.pyfgcrl/=", "aoeuidhtns-", ";qjkxbmwvz"],
  ["Colemak", digits, "qwfpgjluy;[]", "arstdhneio'", "zxcvbkm,./"],
  ["Colemak-DH", digits, "qwfpbjluy;[]", "arstgmneio'", "xcdvzkh,./"],
  ["Colemak-DH Matrix", digits, "qwfpbjluy;[]", "arstgmneio'", "zxcdvkh,./"],
  ["Ergo-L", "1234567890/=", "qcopwjmd★y[]", "asenflrtiu'", "zx-vb.hg,k"],
  ["Workman", digits, "qdrwbjfup;[]", "ashtgyneoi'", "zxmcvkl,./"],
  ["Canary", digits, "wlypkzxou;[]", "crstbfneia'", "jvdgqmh/,."],
  ["Canary Matrix", digits, "wlypbzfou'[]", "crstgmneia;", "qjvdkxh/,."],
  ["Carpalx", digits, "qgmlwyfub;[]", "dstnriaeoh'", "zxcvjkp,./"],
  ["Graphite", "1234567890[]", "bldwz'fouj;=", "nrtsgyhaei,", "qxmcvkp.-/"],
  ["Norman", digits, "qwdfkjurl;[]", "asetgynioh'", "zxcvbpm,./"],
  ["Dvorak (left)", "[]/pfmlj4321", ";qbyurso.65=", "-kcdtheaz87", "'xgvwni,09"],
  ["Dvorak (right)", "1234jlmfp/[]", "56q.orsuyb;=", "78zaehtdck-", "90x,inwvg'"],
];

const positions = [...rows[0].slice(1).join("")];
export const keymaps = rows.map(([name, ...lines]) => {
  const characters = lines.join("");
  return { name, legends: new Map(positions.map((key, i) => [key, characters[i] === "★" ? "dead" : characters[i]])) };
});
