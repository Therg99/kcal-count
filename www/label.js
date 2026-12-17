'use strict';

/* Lectura de tablas nutricionales a partir del texto reconocido (OCR) en una foto de la etiqueta.
   rowsFromBlocks(): reconstruye las filas de la tabla con las posiciones de las palabras.
   parseLabel(): extrae los valores por 100 g, en las unidades que usa la app. */
(function (root) {
  const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  // El OCR suele separar las columnas (nombre / valor) en bloques distintos:
  // agrupamos todas las palabras por altura y las ordenamos de izquierda a derecha.
  function rowsFromBlocks(blocks) {
    const words = [];
    for (const b of blocks || []) {
      for (const l of b.lines || []) {
        for (const e of (l.elements && l.elements.length ? l.elements : [l])) {
          const r = e.boundingBox;
          if (r && e.text) words.push({ text: e.text, x: r.left, cy: (r.top + r.bottom) / 2, h: Math.max(1, r.bottom - r.top) });
        }
      }
    }
    words.sort((a, b) => a.cy - b.cy);
    const rows = [];
    for (const w of words) {
      const row = rows[rows.length - 1];
      if (row && Math.abs(w.cy - row.cy) < Math.max(row.h, w.h) * 0.6) {
        row.items.push(w);
        row.cy += (w.cy - row.cy) / row.items.length;
        row.h = Math.max(row.h, w.h);
      } else {
        rows.push({ cy: w.cy, h: w.h, items: [w] });
      }
    }
    return rows.map(r => r.items.sort((a, b) => a.x - b.x).map(w => w.text).join(' '));
  }

  // [clave, patrón del nombre, unidad de la app, patrón que descarta la fila]
  const RULES = [
    ['f', /^(grasas?|lipidos|materia grasa|grasa total)\b/, 'g', /satur|insat|trans|mono|poli/],
    ['sat', /saturad/, 'g', /insatur|mono|poli/],
    ['trans', /\btrans\b/, 'g'],
    ['c', /^(hidratos de carbono|carbohidratos)\b/, 'g'],
    ['sugAdded', /azucares anadidos/, 'g'],
    ['sug', /azucar/, 'g', /anadid|alcohol/],
    ['fib', /fibra/, 'g'],
    ['p', /^proteinas?\b/, 'g'],
    ['salt', /^sal\b/, 'g'],
    ['sodium', /^sodio\b/, 'g'],
    ['o6', /\blinoleico\b/, 'g', /linolenico/],
    ['ala', /linolenico/, 'g'],
    ['epa', /\b(epa|dha)\b|omega.?3/, 'mg'],
    ['vA', /vitamina a\b|retinol/, 'µg'],
    ['vD', /vitamina d\b/, 'µg'],
    ['vE', /vitamina e\b/, 'mg'],
    ['vK', /vitamina k\b/, 'µg'],
    ['b1', /vitamina b1(?!\d)|tiamina/, 'mg'],
    ['b2', /vitamina b2\b|riboflavina/, 'mg'],
    ['b3', /vitamina b3\b|niacina/, 'mg'],
    ['b5', /vitamina b5\b|pantotenico/, 'mg'],
    ['b6', /vitamina b6\b/, 'mg'],
    ['b7', /vitamina b7\b|biotina/, 'µg'],
    ['b9', /vitamina b9\b|acido folico|folato/, 'µg'],
    ['b12', /vitamina b12\b|cobalamina/, 'µg'],
    ['vC', /vitamina c\b|acido ascorbico/, 'mg'],
    ['col', /^colina\b/, 'mg'],
    ['ca', /^calcio\b/, 'mg'],
    ['ph', /^fosforo\b/, 'mg'],
    ['mg', /^magnesio\b/, 'mg'],
    ['k', /^potasio\b/, 'mg'],
    ['cl', /^(cloruro|cloro)\b/, 'mg'],
    ['fe', /^hierro\b/, 'mg'],
    ['zn', /^(zinc|cinc)\b/, 'mg'],
    ['cu', /^cobre\b/, 'mg'],
    ['mn', /^manganeso\b/, 'mg'],
    ['se', /^selenio\b/, 'µg'],
    ['io', /^yodo\b/, 'µg'],
    ['mo', /^molibdeno\b/, 'µg'],
    ['fl', /^(fluor|fluoruro)\b/, 'mg'],
  ];
  const TO_G = { g: 1, mg: 1e-3, 'µg': 1e-6 };
  const UNIT_ALIASES = { g: 'g', gr: 'g', mg: 'mg', 'µg': 'µg', 'μg': 'µg', ug: 'µg', mcg: 'µg', pg: 'µg' };
  const VALUE = /(<\s*)?(\d+(?:[.,]\d+)?)\s*(mg|µg|μg|ug|mcg|pg|gr|g)?(?![a-z])/;

  // Primer valor de un texto, convertido a la unidad de la app
  function readValue(text, unit) {
    const m = VALUE.exec(text);
    if (!m) return null;
    if (m[1]) return 0; // «< 0,5 g»: cantidad insignificante
    const v = parseFloat(m[2].replace(',', '.'));
    const from = UNIT_ALIASES[m[3]] || unit;
    return Math.round(v * TO_G[from] / TO_G[unit] * 1000) / 1000;
  }

  function readEnergy(rows) {
    for (const r of rows) {
      const m = /(\d+(?:[.,]\d+)?)\s*kcal/.exec(r);
      if (m) return parseFloat(m[1].replace(',', '.'));
    }
    for (const r of rows) {
      // «Valor energético (kJ/kcal) 1550/370»
      const m = /kj\s*\/\s*kcal\D*(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)/.exec(r);
      if (m) return parseFloat(m[2].replace(',', '.'));
    }
    for (const r of rows) {
      const m = /(\d+(?:[.,]\d+)?)\s*kj/.exec(r);
      if (m) return Math.round(parseFloat(m[1].replace(',', '.')) / 4.184);
    }
    return null;
  }

  function parseLabel(rawRows) {
    const rows = rawRows.map(r => norm(r).replace(/\s+/g, ' ').trim()).filter(Boolean);
    const out = {};
    const kcal = readEnergy(rows);
    if (kcal != null && kcal <= 900) out.kcal = kcal;

    rows.forEach((row, i) => {
      const label = row.replace(/^[\s\-–•·*:]+/, '').replace(/^de (las|los) cuales:?\s*/, '');
      for (const [key, re, unit, skip] of RULES) {
        if (key in out) continue;
        const m = re.exec(label);
        if (!m || (skip && skip.test(label))) continue;
        let v = readValue(label.slice(m.index + m[0].length), unit);
        // Fila partida (foto algo torcida): el valor puede haber quedado en la fila siguiente
        if (v == null && rows[i + 1] && /^[<\d]/.test(rows[i + 1])) v = readValue(rows[i + 1], unit);
        if (v == null) continue;
        if (unit === 'g' && v > 100) continue; // por 100 g no puede pasar de 100: lectura errónea
        out[key] = v;
        break;
      }
    });

    // La app registra azúcares libres: si la etiqueta da azúcares añadidos, se usan esos
    if (out.sugAdded != null) out.sug = out.sugAdded;
    delete out.sugAdded;
    if (out.salt == null && out.sodium != null) out.salt = Math.round(out.sodium * 2.5 * 1000) / 1000;
    delete out.sodium;
    return out;
  }

  const api = { rowsFromBlocks, parseLabel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LabelOCR = api;
})(this);
