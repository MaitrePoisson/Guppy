// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const { sumTree, median } = require('../../tools/measure');

const without = ({ bytes, count }) => ({ bytes, count });
const proc = (pid, ppid, name, wsp, cmd = '') => ({ pid, ppid, name, wsp, cmd });

test('sumTree adds the root and all its descendants only', () => {
  const processes = [proc(1, 0, 'guppy.exe', 10), proc(2, 1, 'msedgewebview2.exe', 20), proc(3, 2, 'msedgewebview2.exe', 30), proc(4, 99, 'other.exe', 1000), proc(5, 4, 'child.exe', 1000)];
  assert.deepEqual(without(sumTree(processes, 1, '')), { bytes: 60, count: 3 });
});

test('sumTree also picks the WebView2 processes whose command line holds the profile, even detached', () => {
  const processes = [
    proc(1, 0, 'guppy.exe', 10),
    proc(2, 77, 'msedgewebview2.exe', 20, '"msedgewebview2.exe" --user-data-dir=C:/Temp/guppy-measure-1/webview2'),
    proc(3, 77, 'msedgewebview2.exe', 500, '"msedgewebview2.exe" --user-data-dir=C:\\Temp\\someone-else'),
    proc(4, 77, 'chrome.exe', 700, 'C:\\Temp\\guppy-measure-1'),
  ];
  assert.deepEqual(without(sumTree(processes, 1, 'C:\\Temp\\guppy-measure-1')), { bytes: 30, count: 2 });
});

test('sumTree survives a parent cycle and a missing root', () => {
  const cyclic = [proc(1, 2, 'a.exe', 5), proc(2, 1, 'b.exe', 7)];
  assert.deepEqual(without(sumTree(cyclic, 1, '')), { bytes: 12, count: 2 });
  assert.deepEqual(without(sumTree(cyclic, 9, '')), { bytes: 0, count: 0 });
});

test('median of odd and even lists', () => {
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test('sumTree sums the memory by Chromium process type', () => {
  const processes = [proc(1, 0, 'guppy.exe', 10), proc(2, 1, 'msedgewebview2.exe', 20, 'x --type=renderer --y'), proc(3, 1, 'msedgewebview2.exe', 30, 'x --type=renderer'), proc(4, 1, 'msedgewebview2.exe', 5, 'x --type=gpu-process')];
  assert.deepEqual(sumTree(processes, 1, '').types, { main: 10, renderer: 50, 'gpu-process': 5 });
});
