const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');

function deck() {
  const actions = [];
  const button = id => ({ matches: () => false, click: () => actions.push(id) });
  const help = { open: false, querySelector: () => ({focus() {}}) };
  const controls = { shortcutHelp: help, cutList: { children: [button('first cut')] } };
  for (const id of ['playPause','btnSetStart','btnSetEnd','reloop']) controls[id] = button(id);
  let keydown;
  const document = {getElementById: id => controls[id], addEventListener: (_, fn) => { keydown = fn; }};
  runInNewContext(readFileSync(join(__dirname,'../shortcuts.js'),'utf8'), { document });
  function press(key, element='', extra={}) {
    let prevented = false;
    keydown({key, target: {closest: selectors => selectors.split(', ').includes(element)},
      preventDefault: () => { prevented = true; }, ...extra});
    return prevented;
  }
  return {actions, controls, help, press};
}

test('bindings dispatch from deck controls and preserve native Space activation', () => {
  const {actions,press} = deck();
  for (const key of ['I','o','R','1']) assert.ok(press(key,'button'));
  assert.equal(press(' ','button'),false);
  assert.ok(press(' '));
  assert.deepEqual(actions,['btnSetStart','btnSetEnd','reloop','first cut','playPause']);
});

test('typing, composition, modifiers, repeat and disabled actions pass through', () => {
  const {actions,controls,press} = deck();
  for (const tag of ['input','textarea','select','[contenteditable]']) assert.equal(press('i',tag),false);
  for (const prop of ['ctrlKey','metaKey','altKey','repeat','isComposing','defaultPrevented']) {
    assert.equal(press('i','',{[prop]:true}),false);
  }
  controls.reloop.matches = () => true;
  assert.equal(press('r'),false);
  assert.equal(press('9'),false);
  assert.deepEqual(actions,[]);
});

test('help opens with ? and closes with Escape', () => {
  const {help,press} = deck();
  assert.ok(press('?'));
  assert.ok(help.open);
  assert.ok(press('Escape'));
  assert.equal(help.open,false);
  assert.equal(press('Escape'),false);
});
