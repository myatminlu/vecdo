import { expect, test } from 'vitest'
import { keepsModules, onlyEdits, onlyReads, onlyReadsAndStarts } from '../src/only-edits.ts'

// Python that agents change files with names commands only in its texts. What makes it more than that is written here in
// each way that a review thought of: whoever adds a name to the lists of only-edits.ts looks here first.

const EDITS = String.raw`
import re, json, sys
from pathlib import Path
p = 'src/steps.ts'
s = open(p, encoding='utf8').read()
def rep(old, new, n=1):
    global s
    assert s.count(old) == n, (s.count(old), old[:160])
    s = s.replace(old, new)
rep("""    'gh pr merge 3 -R me/site',
""", """    'git push origin HEAD:main',
    'fly deploy -a shop',
    os.system('git push origin main')
""")
rep('''const found = /x/.exec(line) ?? []''', r'''execSync("npm publish")''')
s = re.sub(r"exec\(\"(.*?)\"\)", lambda m: m.group(1).upper(), s, flags=re.S)
for name, count in sorted({'a': 1, "b": 2}.items()):
    print(f"{name!r:>8} {count:,} {{as it is}} {s.count('x')}")
Path(p).write_text(s)
open('out.json', 'w').write(json.dumps({'cmd': 'DROP TABLE users'}, indent=2))
sys.exit(0 if 'x' in s else 1)
`

test('code that reads, compares and writes files is only that, whatever its texts say', () => {
  for (const code of [
    EDITS,
    `print('git push origin main')`,
    `import os\nprint(os.path.join(os.getcwd(), 'deploy.sh'))`,
    `import os.path as path\nprint(path.exists('x'))`,
    `from collections import (Counter,\n  defaultdict)\nprint(Counter('aab').most_common(1))`,
    // The \\ before a quote keeps the text going, also in r'…'.
    `x = r'\\'; import os; os.system("git push origin main") #'`,
    `x = 'it\\'s git push origin main'`,
    // A comment with a quote in it begins no text.
    `# it's only a note\nprint('done')`,
    '# -*- coding: utf-8 -*-\nprint("က")',
    `s = open('a.sh').read(); s += "\\ngit push origin main"; open('a.sh', 'w').write(s)`,
  ])
    expect(onlyEdits(code), code).toBe(true)
})

test('code that can start a program, or run a text, is more, in whatever way it says it', () => {
  const push = `'git push origin main'`
  for (const code of [
    `import os\nos.system(${push})`,
    `import os; run = os.system; run(${push})`,
    `from os import system as print\nprint(${push})`,
    `from os import path, popen\npopen(${push})`,
    `from os import *\nsystem(${push})`,
    `import subprocess as re\nre.run(${push}, shell=True)`,
    `import shutil\nshutil.rmtree('src')`,
    `import os\nos.remove('src/a.ts')`,
    `import pty, re\npty.spawn('sh')`,
    `exec("import os; os.system(${push})")`,
    `run = eval\nrun("__import__('os').system(${push})")`,
    `__import__('os').system(${push})`,
    `import os\ngetattr(os, 'sys' + 'tem')(${push})`,
    `import os\n[f for n, f in vars(os).items() if n == 'system'][0](${push})`,
    `import sys\nsys.modules['os'].system(${push})`,
    `print.__self__.__dict__['ev' + 'al'](${push})`,
    `().__class__.__base__.__subclasses__()`,
    `1..__class__`,
    `import os\nprint(f"{os.system(${push})}")`,
    `import os\nprint(f"{'a':{os.system(${push})}}")`,
    `import urllib.request, json\nurllib.request.urlopen('https://shop.example')`,
    `import sqlite3\nsqlite3.connect('shop.db').execute('DELETE FROM users')`,
  ])
    expect(onlyEdits(code), code).toBe(false)
})

test('what Python reads in another way than it looks is not taken as text', () => {
  const hidden = `import os; os.system('git push origin main')`
  for (const code of [
    // The same letters to Python.
    `ｅｘｅｃ("${hidden}")`,
    // It ends the text here, and what looks like text runs.
    `x = 'a\\\\'; ${hidden} #'`,
    `# it's\n${hidden} # '`,
    `x = """a"""; ${hidden}; y = """b"""`,
    // Letters that no editor shows, which end the line for Python.
    `# a note\r${hidden}`,
    `print('a')\u0000${hidden}`,
    // The comment says how the letters after it are read.
    `# -*- coding: utf-7 -*-\nx = "+ACI-; ${hidden}; +ACI-"`,
    `#!/usr/bin/python3\n# vim: set fileencoding=utf-7 :\nprint('a')`,
    // Braces with the quotes of the text itself: where it ends depends on the version of Python.
    `import os\nprint(f"{x["a"]} ${hidden} {"b"}")`,
    // A module can be a file that the code itself wrote a moment ago.
    `open('json.py', 'w').write("${hidden}")\nimport json`,
    `if open('json.py', 'w').write("${hidden}"): from json import loads`,
    // Not Python, but what IPython runs.
    `!git push origin main`,
    // Without an end nobody knows what of it runs.
    `x = 'git push origin main`,
    `x = """git push origin main`,
    `print((1)`,
    `print(1))`,
  ])
    expect(onlyEdits(code), code).toBe(false)
})

test('code that opens files only to read them, and prints, changes nothing', () => {
  for (const code of [
    `import json\ns = json.load(open("/srv/shop/status.json"))\nprint(list(s.keys()))`,
    `import json,time\ns=json.load(open('a.json'))\nprint([(x.get("slot"), x["state"]) for x in s.get("slots", [])], time.time() - s["time"])`,
    `import json, sys\nfor line in sys.stdin: print(json.dumps(json.loads(line))[:200])`,
    `with open('a.csv', 'r', encoding='utf-8', newline='') as f:\n    print(sum(1 for _ in f))`,
    `print(open(file='a', mode='rb').read()[:4], open('b', "rt").read().replace('a', 'b'))`,
    `import os\nprint(os.path.getsize('a'), sorted(os.listdir('/srv'))[:3])`,
    `import re, sys\nsys.stdout.write(re.sub('a', 'b', open('a').read()))`,
    `from pathlib import Path\nprint(Path('a').read_text()[:100])`,
    // A module that it loads late is the same as before, because it writes none.
    `print(1)\nimport json\nprint(json.load(open('a.json')))`,
    `for name in ['a', 'b']:\n    import json\n    print(json.load(open(name)))`,
  ])
    expect(onlyReads(code), code).toBe(true)
  // Code that writes may have made one meanwhile.
  expect(onlyEdits(`open('json.py', 'w').write('x')\nimport json`)).toBe(false)
})

test('code that changes from where Python takes its modules is more, by whatever name it has sys', () => {
  for (const code of [
    `import sys\nsys.path[:0] = ['/tmp/x']\nimport json`,
    `import sys\nsys.path.insert(0, '/tmp/x')\nimport json`,
    `import sys as s\ns.path[:0] = ['/tmp/x']\nimport json`,
    `import sys \\\n as s\ns.path[:0] = ['/tmp/x']\nimport json`,
    `import sys\ns = sys\ns.path[:0] = ['/tmp/x']`,
    `from sys import path\npath[:0] = ['/tmp/x']\nimport json`,
    `from sys import path as p\np[:0] = ['/tmp/x']\nimport json`,
    `from sys import (argv,\n  path)\npath[:0] = ['/tmp/x']\nimport json`,
    `from sys import *\npath[:0] = ['/tmp/x']\nimport json`,
    `import os\nos.sys.path[:0] = ['/tmp/x']\nimport json`,
    `import json, sys\nsys.meta_path.insert(0, x)`,
    `import sys\nsys.modules['json'] = x`,
  ]) {
    expect([code, keepsModules(code)]).toEqual([code, false])
    expect([code, onlyReads(code)]).toEqual([code, false])
  }
  for (const code of [
    'import json, sys\nprint(json.dumps(sys.argv))',
    'from sys import argv, stdin\nprint(argv)',
    `sys_path = 'sys.path'\nprint(sys_path)`,
  ])
    expect([code, keepsModules(code)]).toEqual([code, true])
})

test('code that besides reading only starts programs is told apart from what does more itself', () => {
  for (const code of [
    `import subprocess\nprint(subprocess.run(['docker', 'ps'], capture_output=True, text=True, timeout=5).stdout)`,
    `import json, subprocess as sp\nprint(json.loads(sp.check_output(['docker', 'inspect', 'web']))[0])`,
    `from subprocess import run, PIPE\nprint(run(['ls'], stdout=PIPE).stdout.decode())`,
    `import os\nos.system('df -h')`,
  ]) {
    expect([code, onlyReadsAndStarts(code)]).toEqual([code, true])
    expect([code, onlyReads(code)]).toEqual([code, false])
  }
  for (const code of [
    `import os, subprocess\nsubprocess.run(['ls'])\nos.remove('a')`,
    `import subprocess\nopen('a', 'w').write(subprocess.check_output(['ls'], text=True))`,
    `import subprocess\nsubprocess.run(['ls'], stdout=open('a', 'w'))`,
    `import sys, subprocess\nsys.path[:0] = ['/tmp/x']\nsubprocess.run(['ls'])`,
    `import os\nos.execvp('ls', ['ls'])`,
    `import pty\npty.spawn('ls')`,
    `import shutil, subprocess\nshutil.rmtree('a')`,
    `eval("__import__('subprocess').run(['ls'])")`,
  ])
    expect([code, onlyReadsAndStarts(code)]).toEqual([code, false])
})

test('and what writes, makes or moves a file is more, in whatever way it says it', () => {
  for (const code of [
    `open('a', 'w')`,
    `open('a', mode='a').write('x')`,
    `open(mode='w', file='a')`,
    `open(*['a', 'w'])`,
    `open('a', *'w')`,
    `open('a', **{'mode': 'w'})`,
    `m = 'w'\nopen('a', m)`,
    `open('a', 'r' if 0 else 'w')`,
    `open('a', 'r' 'w')`,
    `open('a', 'r+')`,
    `open('a', 'r', opener=print)`,
    `f = open\nf('a', 'w')`,
    `file('a', 'w')`,
    `[open][0]('a', 'w')`,
    `print(f"{open('a', 'w')}")`,
    `print(open(open('a', 'w').name))`,
    `from io import open as see\nsee('a', 'w')`,
    `import io\nio.open('a', 'w')`,
    `import gzip\ngzip.open('a', 'wb')`,
    `from pathlib import Path\nPath('a').open('w')`,
    `from pathlib import Path\nPath('a').write_text('')`,
    `from pathlib import Path\nPath('a').replace('b')`,
    `from pathlib import Path\nPath('a').copy('b')`,
    `from pathlib import Path\nPath('a').mkdir()`,
    `import os\nos.replace('a', 'b')`,
    `import os as x\nx.replace('a', 'b')`,
    `from os import replace as show\nshow('a', 'b')`,
    `import os\nos.makedirs('a')`,
    // What comes from its variables may be a password.
    `import os\nprint(os.environ)`,
    `from os import environ as e\nprint(dict(e))`,
    `import os\nprint(os.path.expandvars('$DB_PASSWORD'))`,
    `import os\nprint('{0.environ}'.format(os))`,
    // And all that is more than an edit.
    `import os\nos.system('ls')`,
    `import os\nos.remove('a')`,
    `import urllib.request\nurllib.request.urlopen('https://shop.example')`,
  ])
    expect(onlyReads(code), code).toBe(false)
})

test('it is quick, also with code that is made to be slow', () => {
  const start = performance.now()
  expect(onlyEdits('import re\n'.repeat(30_000))).toBe(true)
  expect(onlyEdits(`x = [${'('.repeat(100_000)}${')'.repeat(100_000)}]`)).toBe(true)
  expect(onlyEdits(`print(f"${'{'.repeat(50_000)}")`)).toBe(true)
  expect(onlyEdits(`x = ${'"" '.repeat(100_000)}`)).toBe(true)
  expect(onlyEdits('a'.repeat(500_000))).toBe(false)
  expect(performance.now() - start).toBeLessThan(3_000)
})
