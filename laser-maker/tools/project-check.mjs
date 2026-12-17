// Self-check for modules/project-file.js — run: node --no-warnings laser-maker/tools/project-check.mjs
import assert from 'node:assert/strict';
import { packProject, unpackProject } from '../modules/project-file.js';

const A = 'data:image/png;base64,AAAA', B = 'data:image/png;base64,BBBB', C = 'data:image/jpeg;base64,CCCC';
const svg = `<svg>\n<image xlink:href="${A}" href="${A}"/><image xlink:href="${B}" href="${B}"/>\n</svg>\n`;
const project = {
  artboard: { w: 12, h: 8, unit: 'in' }, name: 'Lawson', project: 'Ball',
  shapes: [
    { type: 'image', attrs: { href: C, etchHref: B } },            // original is not in the drawing
    { type: 'group', children: [{ type: 'image', attrs: { href: A } }] },
    { type: 'text', attrs: { content: 'a--->b --> é 🐉 @0 "q" \\ <!--' } },
  ],
};

const file = packProject(svg, project);
assert.deepEqual(unpackProject(file), { v: 1, ...project });
assert.equal(file.split('AAAA').length, 3, 'drawn pixels are not stored again');
assert.ok(!file.split('<!--laser-maker-project')[1].replace(/-->\s*$/, '').includes('--'), 'valid XML comment');
assert.deepEqual(unpackProject(file.replace(/\n/g, '\r\n')), { v: 1, ...project });

assert.equal(unpackProject(file.replace('<image', '<image x="9"')), null, 'drawing edited elsewhere');
assert.equal(unpackProject(svg), null, 'old export');
assert.equal(unpackProject(file.replace('"shapes"', '"shapes')), null, 'damaged');

const text = content => ({ type: 'text', attrs: { content } });
const group = (...children) => ({ type: 'group', children });
const messy = { shapes: [text(''), text(' \n'), text('Hi'), group(text('')), group(text(''), text('Yo')), { type: 'text', attrs: {} }] };
assert.deepEqual(unpackProject(packProject(svg, messy)).shapes, [text('Hi'), group(text('Yo'))], 'empty text is dropped on open');
console.log('project-file: ok');
