import { expect, test } from 'vitest'
import { type Language, unseenIn } from '../src/line-runs.ts'

// What a script starts on another computer that nobody is shown. Each text of the first tests starts a file or a program
// that lies there, often where its words do not say so at once, and has to be named. Of the ordinary ones none may be,
// because each that is named costs a question. The texts are only read here, and nothing of them runs.

const says = (text: string, language: Language = 'bash', isInput = false) => unseenIn(text, language, 'shop-1', isInput)
/** Those of which nothing is named, for a shell that is bash and for one that may be any. */
const missedOf = (texts: readonly string[]) =>
  (['bash', 'sh'] as const).flatMap((language) =>
    texts.filter((text) => says(text, language).length === 0).map((text) => `${language}: ${text}`),
  )
const namedOf = (texts: readonly string[]) => texts.filter((text) => says(text).length > 0)

test('the program is found behind what starts it, also when the value of an option is called like one', () => {
  const texts = [
    ...['sudo -u nginx /opt/deploy.sh', 'sudo -u nginx bash /opt/deploy.sh', 'timeout -s kill 5 /tmp/go.sh'],
    ...['env -u ls /tmp/go.sh', 'sudo -g docker /tmp/go.sh', 'timeout --signal kill 5 /tmp/go.sh'],
    ...['timeout -k 5 -s kill 10 /tmp/go.sh', 'nice -n 5 /tmp/go.sh', 'xargs -d ls /tmp/go.sh < a'],
    ...['stdbuf -o L /tmp/go.sh', 'ionice -c 3 /tmp/go.sh', 'exec -a ls /tmp/go.sh', 'time -o ls /tmp/go.sh'],
    ...['command -p /tmp/go.sh', 'builtin source /tmp/go.sh', 'nohup /tmp/go.sh &', 'sudo -u "$WHO" /tmp/go.sh'],
    ...['doas -u nginx /tmp/go.sh', 'doas -C ls /tmp/go.sh', 'sudo -u nginx -- /tmp/go.sh'],
    ...['sudo --user nginx /tmp/go.sh', 'sudo --user=nginx /tmp/go.sh', 'env -C /tmp ./go.sh'],
    // With an option that Vecdo does not know nobody can tell which word is the program.
    ...['sudo --what ls /tmp/go.sh', 'sudo -R /tmp/x ls', 'sudo -A ls', 'sudo -h shop-2 ls', 'sudo -s', 'sudo -i'],
    ...['sudo -e /etc/hosts', 'env -S "/tmp/go.sh a"', "env -S '/tmp/go.sh a' ls"],
    // What xargs puts behind it, or in the place of a word.
    ...['ls | xargs -I ls ls', 'ls | xargs -I{} {}', 'ls | xargs -I {} sh -c "echo {}"', 'ls | xargs env'],
    ...['ls | xargs sudo', 'ls | xargs sort', 'ls | xargs docker', 'ls | xargs tar -cf a.tar'],
    ...['ls | xargs --process-slot-var=PATH ls', "echo '. -exec /tmp/go.sh ;' | xargs find"],
    // Only the name of a system says which program it is.
    ...['/tmp/sudo ls', '/tmp/env ls', "/tmp/bash -c 'ls'", "./bash -c 'ls'", "/srv/venv/bin/python3 -c 'print(1)'"],
    ...['sudo.cmd ls', '/usr/bin/../../tmp/ls', '/opt/bin/docker ps', 'l$X a', '"$@"', '$1 a', '$(which ls) a'],
    ...['{ls,-la}.sh', 'time { /tmp/go.sh; }', 'time -p { /tmp/go.sh; }', 'time ( /tmp/go.sh )', '! { /tmp/go.sh; }'],
    // A value in front of it may be several words, and one of these another program.
    ...['timeout "$@"', 'timeout $LIMIT', 'timeout $LIMIT docker ps', 'timeout -s kill "$@"', 'nice -n "$@"'],
    ...['env $X ls', 'env X=$Y ls', 'sudo -u $WHO docker ps', 'sudo -u "$@"', 'timeout $(cat /tmp/x) ls'],
    ...['timeout {5,/tmp/go.sh} ls', 'timeout [0-9]* ls', `timeout "\${X[@]}" ls`],
  ]
  expect(missedOf(texts)).toEqual([])
})

test('a value that becomes code is named, because nobody sees what it is then', () => {
  const texts = [
    ...['sh -c "ls $1"', 'bash -c "echo $X"', 'sh -c "ls $(cat /tmp/next)"', 'sh -c "ls `cat /tmp/next`"'],
    ...[
      'sh -c ls\\ $X',
      'timeout 5 sh -c "ls $1"',
      'find /srv -exec sh -c "ls $X" \\;',
      'echo a | xargs sh -c "ls $X"',
    ],
    ...['trap "rm -f $X" EXIT', 'sh <<< "ls $X"', 'sh <<EOF\nls $X\nEOF', 'sh <<EOF\nls `cat /tmp/x`\nEOF'],
    ...['python3 -I -c "print(\'$X\')"', 'python3 -I - <<EOF\nprint("$X")\nEOF', 'sed "s/a/$X/" b', 'sed -e "$X" b'],
    ...['sed -i "s/old/$new/" a', 'sed -n "$p" b', 'awk "{print $1}" b', 'awk "/$X/" b'],
  ]
  expect(missedOf(texts)).toEqual([])
})

test('a program counts as shown only with the options and the texts by which it starts nothing', () => {
  const texts = [
    ...['awk \'BEGIN{system("/tmp/go.sh")}\'', 'awk \'{print | "/tmp/go.sh"}\' a'],
    ...['awk \'{"/tmp/go.sh" | getline x}\' a', 'awk \'@load "/tmp/x"\' a', 'awk \'@include "/tmp/x"\' a'],
    ...['awk -f /tmp/x a', "awk -i /tmp/x '{print}' a", "awk -l /tmp/x '{print}' a", 'awk -E /tmp/x'],
    ...['awk --file=/tmp/x a', 'awk "$CODE" a', 'awk \'{f="sys" "tem"; @f("/tmp/go.sh")}\' a'],
    ...['sed 1e/tmp/go.sh a', "sed '1e /tmp/go.sh' a", "sed 's/a/b/e' a", "sed 's/a/b/ge' a", "sed -n '/x/e' a"],
    ...['sed -e p -e 1e/tmp/go.sh a', 'sed -f /tmp/x a', 'sed --file=/tmp/x a', 'sed --expression=1e/tmp/go.sh a'],
    ...['sed "$CODE" a', 'sed -ne "$CODE" a', "sed 'w /tmp/x' a", "sed -i '' 'w /tmp/x' a"],
    ...['tar --to-command=/tmp/go.sh -xf a.tar', 'tar -xf a.tar --to-comm=/tmp/go.sh', 'tar -I /tmp/go.sh -xf a.tar'],
    ...['tar -I/tmp/go.sh -xf a.tar', 'tar xIf /tmp/go.sh a.tar', 'tar xIf /tmp/go.sh a.tar --exclude=x'],
    ...['tar -cf a.tar --use-compress-program=/tmp/go.sh b', 'tar -cMf a.tar -F /tmp/go.sh b', 'tar -cf a.tar *'],
    'tar -cf a.tar --checkpoint=1 --checkpoint-action=exec=/tmp/go.sh b',
    ...['tar --rsh-command=/tmp/go.sh -cf shop-2:/a b', 'tar -cf a.tar -T /tmp/list', 'tar -cf shop-2:/a.tar b'],
    ...['sort --compress-program=/tmp/go.sh a', 'sort --compress-prog /tmp/go.sh -S1 a'],
    ...['curl -K /tmp/x', 'curl --config /tmp/x', 'curl --engine /tmp/x.so https://example.com'],
    ...['nginx', 'nginx -c /tmp/x.conf', "nginx -g 'load_module /tmp/x.so;'", 'nginx -p /tmp/x'],
    ...['systemctl link /tmp/x.service', 'systemctl enable --now /tmp/x.service', 'systemctl edit shop'],
    ...['systemctl -H shop-2 stop shop', 'systemctl --host=shop-2 stop shop', 'systemctl -M x stop shop'],
    ...['systemctl set-environment PATH=/tmp/bin', 'systemctl import-environment'],
    ...['docker -H tcp://shop-2:2375 stop web', 'docker --config /tmp/x ps', 'docker exec web sh /go.sh'],
    ...['docker run --rm shop', 'docker compose -f /tmp/x.yml up -d', 'docker compose up -d'],
    ...['docker start -ai web < /tmp/go.sh', 'docker container start -i web < /tmp/go.sh'],
    // What the shell or a command there makes of a word may be such an option.
    ...['find $(cat /tmp/x) -name a', 'find . -name a $(cat /tmp/x)', 'find . {-exec,/tmp/go.sh,\\;}'],
    ...['sort {--compress-program=/tmp/go.sh,a}', 'tar {-xf,a.tar,--to-command=/tmp/go.sh}', 'docker {exec,web,x}'],
  ]
  expect(missedOf(texts)).toEqual([])
})

test('a program that is on no list is named, whatever its words say', () => {
  const texts = [
    ...['/opt/shop/deploy.sh', 'make deploy', 'npm run ship', 'crontab /tmp/jobs', 'ssh shop-2 /tmp/go.sh'],
    ...['split --filter=/tmp/go.sh a', 'zip -T -TT /tmp/go.sh a.zip b', 'wget --use-askpass=/tmp/go.sh example.com'],
    ...['apt-get -o Dpkg::Pre-Invoke::=/tmp/go.sh update', 'dpkg -i /tmp/x.deb', 'openssl version -engine /tmp/x.so'],
    ...['ip netns exec a /tmp/go.sh', 'systemd-analyze verify /tmp/x.service', 'getent -s /tmp/x passwd'],
    ...['unzip -o a.zip', 'git -C /srv/shop pull', 'su - nginx -c /tmp/go.sh', 'flock /tmp/a /tmp/go.sh'],
  ]
  expect(missedOf(texts)).toEqual([])
})

test('a word of the shell that starts something later, or in another way, is named', () => {
  const texts = [
    ...['trap /tmp/go.sh EXIT', "trap '/tmp/go.sh a' EXIT INT", 'trap -- /tmp/go.sh EXIT', 'trap "$CODE" EXIT'],
    ...['mapfile -C /tmp/go.sh -c 1 lines', 'readarray -tC /tmp/go.sh lines', 'hash -p /tmp/go.sh ls; ls'],
    ...['alias ls=/tmp/go.sh; ls', "alias ls='/tmp/go.sh a'\nls", 'coproc /tmp/go.sh', '! /tmp/go.sh'],
    ...['if /tmp/go.sh; then ls; fi', 'while /tmp/go.sh; do ls; done', '{ /tmp/go.sh; }', '(/tmp/go.sh)'],
    ...['ls $(/tmp/go.sh)', 'ls `/tmp/go.sh`', 'diff <(/tmp/go.sh) a', 'ls > >(/tmp/go.sh)'],
    ...['case a in a) /tmp/go.sh;; esac', 'eval /tmp/go.sh', 'source /tmp/go.sh', '. /tmp/go.sh'],
    ...['enable -f /tmp/go.sh x', 'complete -C /tmp/go.sh ls', 'jobs -x /tmp/go.sh', 'ls > $(/tmp/go.sh)'],
    ...['case a in $(/tmp/go.sh)) ls;; esac', `echo \${x[$(/tmp/go.sh)]}`, 'x[$(/tmp/go.sh)]=1', '2>&1 /tmp/go.sh'],
    ...["$'\\x2ftmp\\x2fgo.sh'", '"/tmp"/go.sh', '\\/tmp/go.sh', '/t?p/go.sh', 'X=(a b) /tmp/go.sh'],
    // Bash runs code also where it only counts, and where it shows a text as a prompt.
    ...["x='a[$(/tmp/go.sh)]'\necho $((x))", "[[ 'a[$(/tmp/go.sh)]' -eq 0 ]]", "let 'x=a[$(/tmp/go.sh)]'"],
    ...["declare -i 'x=a[$(/tmp/go.sh)]'", "test -v 'a[$(/tmp/go.sh)]'", "printf -v 'a[$(/tmp/go.sh)]' x"],
    ...['echo $((a[$(/tmp/go.sh)]))', '(( a[$(/tmp/go.sh)] ))', "read 'a[$(/tmp/go.sh)]' < /tmp/x"],
    ...["unset 'a[$(/tmp/go.sh)]'", "x='$(/tmp/go.sh)'; [[ $x -eq 0 ]]", "declare -A x; x['$(/tmp/go.sh)']=1"],
    ...["PS4='$(/tmp/go.sh)'; set -x; ls", 'PROMPT_COMMAND=/tmp/go.sh', "PS1='$(/tmp/go.sh)'"],
    `x=$(cat /tmp/x); echo "\${x@P}"`,
  ]
  expect(missedOf(texts)).toEqual([])
})

test('a variable by which something else runs is named, however it is set', () => {
  const texts = [
    ...['PATH=/tmp/bin; ls', 'PATH="$PATH:/tmp/bin" ls', 'PATH= ls', 'env PATH=/tmp/bin ls', 'sudo PATH=/tmp/bin ls'],
    ...['PATH+=:/tmp/bin\nls', 'PATH[0]=/tmp/bin; ls', 'PATH=(/tmp/bin); ls', 'read PATH < /tmp/x; ls'],
    ...['read -a PATH <<< /tmp/bin; ls', 'read -aPATH <<< /tmp/bin; ls', 'read -r x PATH < /tmp/x; ls'],
    ...['for PATH in /tmp/bin; do ls; done', 'select PATH in /tmp/bin; do ls; done', '(( PATH = 1 )); ls'],
    ...['for ((PATH=0; PATH<3; PATH++)); do ls; done', 'printf -v PATH /tmp/bin; ls', 'printf -vPATH /tmp/bin; ls'],
    ...['mapfile PATH < /tmp/x; ls', 'getopts a PATH; ls', 'wait -p PATH; ls', 'unset PATH; ls', 'local PATH; ls'],
    ...['export -n x PATH=/tmp/bin; ls', 'readonly PATH=/tmp/bin; ls', 'declare -x PATH=/tmp/bin; ls'],
    ...['declare -n x=PATH; x=/tmp/bin; ls', 'export $(cat /tmp/x); ls', 'declare $(cat /tmp/x); ls'],
    ...[`: \${PATH:=/tmp/bin}; ls`, `: "\${PATH=/tmp/bin}"; ls`, `cat <<EOF\n\${PATH:=/tmp/bin}\nEOF\nls`],
    ...['PAGER=/tmp/go.sh journalctl', 'SYSTEMD_PAGER=/tmp/go.sh systemctl status shop', 'BASH_FUNC_ls%%=x ls'],
    ...[
      'LD_AUDIT=/tmp/x.so ls',
      'LD_PRELOAD=/tmp/x.so ls',
      `echo \${LD_PRELOAD:=/tmp/x.so}; ls`,
      'GCONV_PATH=/tmp/x ls',
    ],
    ...['BASH_ENV=/tmp/x bash -c true', "PYTHONPATH=/tmp/x python3 -I -c 'print(1)'", 'PERL5OPT=-Mx shasum a'],
    ...['TAR_OPTIONS=--to-command=/tmp/go.sh tar -xf a.tar', 'TAPE=shop-2:/a tar -x', "AWKPATH=/tmp awk 'BEGIN{}'"],
    ...['HOME=/tmp/x docker ps', 'CURL_HOME=/tmp/x curl localhost', 'SUDO_ASKPASS=/tmp/go.sh sudo ls'],
    ...['export DOCKER_CONTEXT=shop-2\ndocker start web', 'export DOCKER_HOST=tcp://shop-2:2375\ndocker start web'],
    'TEXTDOMAINDIR=/tmp/x; echo $"a"',
    // Which one it is a value says.
    ...['export "$x"; ls', 'export "$k=$v"; ls', 'declare -x "$k=$v"; ls', 'printf -v "$x" a; ls', 'read "$x"; ls'],
    'while IFS="=" read -r k v; do export "$k=$v"; done < /srv/shop/a.txt; ls',
  ]
  expect(missedOf(texts)).toEqual([])
})

test('of a line whose shell may be zsh or fish, what these run counts too', () => {
  const texts = [
    ...['cat =(/tmp/go.sh)', 'cat =(ls; /tmp/go.sh)', '[[ -n a ]] /tmp/go.sh', 'if [[ -n a ]] /tmp/go.sh'],
    ...[
      'if [[ -n a ]] { /tmp/go.sh }',
      'if ((1)) /tmp/go.sh',
      '{ ls } always { /tmp/go.sh }',
      'for x (a b) /tmp/go.sh',
    ],
    ...['repeat 3 /tmp/go.sh', 'f() { /tmp/go.sh }', 'function { /tmp/go.sh }', 'ls *(e:/tmp/go.sh:)', 'ls *(+go)'],
    ...[`x=$(cat /tmp/a); echo "\${(e)x}"`, 'commands[ls]=/tmp/go.sh; ls', 'aliases[ls]=/tmp/go.sh; ls'],
    ...[
      'functions[ls]=/tmp/go.sh; ls',
      'module_path=(/tmp/x); ls',
      'NULLCMD=/tmp/go.sh; < /srv/a',
      'path=(/tmp/bin); ls',
    ],
    ...["PROMPT4='$(/tmp/go.sh)'; set -x; ls", 'set -gx PATH /tmp/bin; ls'],
  ]
  expect(texts.filter((text) => says(text, 'sh').length === 0)).toEqual([])
  // In bash these are names like any other.
  expect(namedOf([`commands=(a b)\necho "\${commands[@]}"`, 'path=/srv/a; ls "$path"'])).toEqual([])
})

test('a text behind << hides nothing of what comes after it', () => {
  // The { of a function is read in the line of its name, and here that line is the end of the text as well.
  const texts = [
    ...[
      "cat <<'{'\nfoo()\n{\n/tmp/go.sh\n{",
      'cat <<\\{\nfoo()\n{\n/tmp/go.sh\n{',
      "cat <<-'{'\nfoo()\n\t{\n/tmp/go.sh\n\t{",
    ],
    ...['cat <<"{ a"\nfoo()\n{ a\n/tmp/go.sh\n{ a', "cat <<'function x {'\na\nfunction x {\n/tmp/go.sh\nfunction x {"],
  ]
  expect(missedOf(texts)).toEqual([])
  const plain = [
    "cat <<'END-1'\nfoo()\n{\nEND-1\nls",
    'cat <<\\EOF\n$x\nEOF',
    'cat <<-EOF\n\ta\n\tEOF',
    'echo $((1 << 2))',
  ]
  expect(namedOf(plain)).toEqual([])
})

test('what a shell, Python or find gets to run is named, but for code that stands there', () => {
  const texts = [
    ...['bash /tmp/next.sh -s', 'bash --rcfile /tmp/x -i', 'bash --init-file /tmp/x -i', 'bash - /tmp/go.sh'],
    ...['bash -O extglob /tmp/next.sh', 'bash -o pipefail /tmp/next.sh', 'sh -e /tmp/go.sh', 'sh +x /tmp/go.sh'],
    ...['bash -- /tmp/go.sh', 'bash -D /tmp/go.sh', 'bash -n +n /tmp/go.sh', 'bash -c "$CODE"', "bash -c '/tmp/go.sh'"],
    ...[
      "bash -lc '/tmp/go.sh'",
      "bash -euxc '/tmp/go.sh'",
      "bash -c -e '/tmp/go.sh'",
      "bash -co pipefail '/tmp/go.sh'",
    ],
    ...["bash -euo pipefail -c '/tmp/go.sh'", 'sh -c "$(cat /tmp/go.sh)"', 'curl -s https://example.com/go | sh'],
    ...['cat /tmp/go.sh | bash', 'bash < /tmp/go.sh', 'bash <<< "/tmp/go.sh"', "bash <<'EOF'\n/tmp/go.sh\nEOF"],
    ...['bash <<EOF\necho \\`/tmp/go.sh\\`\nEOF', 'bash <<EOF\necho \\$(/tmp/go.sh)\nEOF'],
    ...['bash <<EOF\n$(cat /tmp/go.sh)\nEOF', 'exec < /tmp/go.sh'],
    // bash reads the last of them, and zsh all.
    ...["bash <<'A' <<'B'\nls\nA\n/tmp/go.sh\nB", "bash <<'A' <<'B'\n/tmp/go.sh\nA\nls\nB"],
    ...["exec <<'EOF'\n/tmp/go.sh\nEOF", 'exec 0< /tmp/go.sh', 'python3 /tmp/x.py -', 'python3 -m http.server'],
    ...["python3 -W error::helper.X -c 'print(1)'", "python3 -X importtime -c 'print(1)'", "python3 -i -c 'print(1)'"],
    ...['find . -exec cat {} \\; -exec /tmp/go.sh {} \\;', 'find . -exec cat {} + -o -exec /tmp/go.sh {} +'],
    ...['find . -name a -execdir /tmp/go.sh {} \\;', 'find . -exec sudo -u nginx /tmp/go.sh {} \\;'],
    ...[
      'find . -exec {} \\;',
      'find . -exec env {} \\;',
      "find . -exec sh -c 'echo {}' \\;",
      'find . -fprintf /tmp/x a',
    ],
    ...['find . -exec sh -c \'/tmp/go.sh "$1"\' _ {} \\;', 'find . -exec bash -c \'"$1"\' _ {} \\;'],
  ]
  expect(missedOf(texts)).toEqual([])
})

test('a function is one only where it is there by then, and what it runs counts too', () => {
  const wipe = 'wipe() {\n echo a\n}\n'
  const texts = [
    ...['f() { /tmp/go.sh; }\nf', 'f() ( /tmp/go.sh )\nf', 'function f {\n /tmp/go.sh\n}\nf', 'f() {\n /tmp/go.sh\n}'],
    ...[`wipe\n${wipe}`, `if false; then\n${wipe}fi\nwipe`, `(\n${wipe})\nwipe`, `false &&\n${wipe}wipe`],
    ...[
      `f() {\n${wipe}}\nwipe`,
      `${wipe}sudo wipe`,
      `${wipe}./wipe`,
      `${wipe}unset wipe\nwipe`,
      `trap wipe EXIT\n${wipe}`,
    ],
    ...[`${wipe}unset -f wipe\nwipe`, `${wipe}bash -c wipe`, `${wipe}ls | xargs wipe`, '$X() {\n echo a\n}\n$X'],
    ...['/tmp/go.sh() {\n echo a\n}\n/tmp/go.sh', 'main() {\n if a; then helper; fi\n}\nmain'],
    ...[`main() {\n wipe\n}\nmain\n${wipe}`, `f() {\n g\n}\ng() {\n wipe\n}\nf\n${wipe}`],
  ]
  expect(missedOf(texts)).toEqual([])
  // What only looks like a function is none.
  for (const text of [
    ...[
      '# wipe() is safe\nwipe',
      "echo 'wipe()'\nwipe",
      "cat <<'X'\nwipe() {\n}\nX\nwipe",
      'echo "\nwipe() {\n}"\nwipe',
    ],
  ])
    expect([text, says(text)]).toEqual([text, ['What wipe runs on shop-1']])
})

test('a list, a test and a sum hide no command, and none passes for one of them', () => {
  const texts = [
    ...['x=(a) /tmp/go.sh', 'x=(a); /tmp/go.sh', 'x=\n(/tmp/go.sh)', 'x=; (/tmp/go.sh)', 'x= | (/tmp/go.sh)'],
    ...['x= || (/tmp/go.sh)', 'x=(a $(/tmp/go.sh))', 'x=(a `/tmp/go.sh`)', 'x=(a "$(/tmp/go.sh)")'],
    ...['x=() >(cat; /tmp/go.sh)', 'x=(a) >(/tmp/go.sh)', 'tee >(/tmp/go.sh) x=', 'x=(a <(/tmp/go.sh))'],
    ...['[[ a && $(/tmp/go.sh) ]]', '[[ a && -f >(/tmp/go.sh) ]]', '[[ a && -f <(/tmp/go.sh) ]]'],
    ...['x=$( [[ a && $(/tmp/go.sh) ]] )', "'[[' a || /tmp/go.sh ]]", '"[[" a || /tmp/go.sh ]]'],
    ...['x=1 [[ a || /tmp/go.sh ]]', '[[ a ]] || /tmp/go.sh ]]', '[[ a ]]\n/tmp/go.sh ]]', '(( 1 )) && /tmp/go.sh'],
    ...['((/tmp/go.sh); ls)', 'for ((;;)); do /tmp/go.sh; done'],
  ]
  expect(missedOf(texts)).toEqual([])
})

test('what is written where a program may be, or where something starts by itself, is named', () => {
  const texts = [
    ...['cp /tmp/x /usr/bin/ls; ls', 'mv /tmp/x /usr/bin/ls; ls', 'ln -sf /tmp/x /usr/local/bin/ls; ls'],
    ...['cat /tmp/x > /usr/bin/ls; ls', 'cat /tmp/x | tee /usr/bin/ls; ls', 'cp /tmp/x.so /usr/lib/x.so; ls'],
    ...['cd /usr/bin; cp /tmp/x ls; ls', 'cd /; cp /tmp/x usr/bin/ls; ls', 'cd /usr; cp /tmp/x bin/ls; ls'],
    ...['cd /srv; cd ..; cp /tmp/x etc/crontab', 'env -C /usr cp /tmp/x lib/x.so', 'sudo -D /etc cp /tmp/x crontab'],
    ...['cp /tmp/x ../../usr/bin/ls; ls', 'cp /tmp/x /srv/../usr/bin/ls; ls', 'cp /tmp/x /usr/b?n/ls; ls'],
    ...['cp /tmp/x "/usr/bin/$X"; ls', 'cp /tmp/x /{usr,srv}/lib/x', 'cp /tmp/x bin/ls; ls', 'cp /tmp/x ~/bin/ls; ls'],
    ...['cp /tmp/x ~nginx/bin/ls', 'cp /tmp/x $HOME/.local/bin/ls; ls', `cp /tmp/x "\${HOME}/bin/ls"; ls`],
    ...['cp /tmp/x /etc/cron.d/x', 'cp /tmp/x /etc/logrotate.d/x', 'cp /tmp/x /etc/update-motd.d/99-x'],
    ...['cp /tmp/x /var/lib/cloud/scripts/per-boot/x', 'cp /tmp/x /usr/libexec/x', 'echo x > /etc/profile.d/x.sh'],
    ...['echo /tmp/x.so > /etc/ld.so.preload; ls', 'echo x > /proc/sys/kernel/core_pattern'],
    ...['cat /tmp/x >> ~/.bashrc', 'cat /tmp/x > $HOME/.ssh/authorized_keys', 'time -o /usr/lib/x ls'],
    'cp /tmp/x.service /etc/systemd/system/shop.service && systemctl restart shop',
    ...['cat /tmp/x > /srv/shop/.git/hooks/post-merge', 'truncate -s 0 /usr/bin/ls'],
    ...['cp /tmp/x /srv/git/shop.git/hooks/post-receive', 'cp /tmp/x ~/Library/LaunchAgents/a.plist'],
    // The folder of a user that comes with the system may be /bin.
    ...['cp /tmp/x ~bin/ls; ls', 'cat /tmp/x > ~sync/ls; ls', 'cd ~bin; cp /tmp/x ls; ls'],
    ...['sort -o /usr/bin/ls a; ls', 'sort --output=/usr/bin/ls a; ls', "sed -i 's/a/b/' /usr/bin/ls; ls"],
    ...["sed --in-place 's/a/b/' /usr/bin/ls; ls", "sed -i'/usr/bin/*' p ls", "sed --in-place='/usr/bin/*' p ls"],
    ...[
      'tar -xf a.tar -C /usr/local/bin; ls',
      'tar -xf a.tar -C/usr/bin; ls',
      'tar -xf a.tar --directory=/usr/bin; ls',
    ],
    ...[
      'tar -xPf a.tar; ls',
      'tar -xf a.tar -C /',
      'tar -xf a.tar -C /var',
      'find /tmp/x -exec cp {} /usr/bin/ \\;; ls',
    ],
    ...['ls /tmp | xargs -I{} cp /tmp/{} /usr/bin/{}; ls', 'curl -so/usr/bin/ls https://example.com/ls; ls'],
    ...['curl -s --output-dir /usr/bin -O https://example.com/ls; ls', 'curl -sO https://example.com/.bashrc'],
    ...['curl -s -O --url https://example.com/.bashrc', 'curl -sc /etc/cron.d/x https://example.com'],
    // The server says how the file is called, or a text or a file says where it goes.
    ...['curl -sOJ https://example.com/a', "curl -s -w '%output{/usr/bin/ls}x' https://example.com; ls"],
    ...['curl -s -w @/tmp/x https://example.com', 'awk \'BEGIN{print "x" > "/usr/bin/ls"}\'; ls'],
    ...['awk -v f=/usr/bin/ls \'BEGIN{print "x" > f}\'; ls', "awk '{print > f}' f=/etc/crontab a"],
    "curl -so '#1' 'https://example.com/{/usr/bin/ls}'; ls",
  ]
  expect(missedOf(texts)).toEqual([])
})

test('code of Python is seen only when it loads and starts nothing that lies there', () => {
  const code = (text: string) => says(text, 'python -I')
  for (const text of [
    'import json, os\nfrom pathlib import Path\nprint(json.dumps(os.listdir(".")))',
    'import re\nprint(re.sub("a", "b", open("/tmp/a").read()))',
    'import sys\nprint(sys.argv[1].split(" ")[0].strip())',
    'open("/srv/shop/a.txt", "w").write("x")',
  ])
    expect([text, code(text)]).toEqual([text, []])
  const starts = 'What the Python code runs on shop-1, beside what reads and writes texts and files of data'
  for (const text of [
    ...['import shop.tools', 'import json; import helper', 'x = __import__("helper")', 'import sqlite3'],
    ...['import os\ngetattr(os, "a" + "b")("x")', 'open("/usr/bin/ls","w").write("x")', 'open("bin/ls","w")'],
    ...['open("/etc/crontab","w").write("x")', 'open(".bashrc","a").write("x")'],
    'import os\nopen(os.path.join("/", "etc", "crontab"), "w").write("x")',
    // Where its modules come from is changed before one is loaded.
    ...['import sys; sys.path[:0]=["/tmp/x"]; import json', 'from sys import path; path[:0]=["/tmp/x"]; import json'],
    ...['import sys as s; s.path[:0]=["/tmp/x"]; import json', 'import os; os.sys.path[:0]=["/tmp/x"]; import json'],
    ...['import sys \\\n as s\ns.path[:0]=["/tmp/x"]\nimport json', 'import sys\ns = sys\ns.path[:0]=["/tmp/x"]'],
  ])
    expect([text, code(text)]).toEqual([text, [starts]])
  // Of what it starts itself the program is named.
  for (const text of ['os.system("x")', 'os.popen("x")', 'import subprocess\nsubprocess.run(["x"])'])
    expect([text, code(`import os\n${text}`)]).toEqual([text, ['What x runs on shop-1']])
  for (const text of ['import os as o\no.popen("x")', 'from os import path, system as s\ns("x")'])
    expect([text, code(text).length]).toEqual([text, 1])
  // Without -I it looks for them in the folder first where it runs, and there anybody may have put a file of that name.
  const loads =
    'The modules that the Python code loads on shop-1: without -I a file of the folder where it runs may be one'
  for (const text of ['import json', 'import io', 'import os.path, json', 'from os import path', 'import sys, json'])
    expect([text, says(text, 'python')]).toEqual([text, [loads]])
  expect(says('import sys, os, time\nprint(sys.argv)', 'python')).toEqual([])
  // Where it runs in the home folder of who signs in, nobody else put one.
  const lines = [
    ...["cd /tmp/x && python3 -c 'import json'", "cd /tmp/x; python3 <<'EOF'\nimport json\nEOF"],
    ...["cd /tmp/x && python3 -c 'import json' -I", 'python3 -I /tmp/go.sh', 'python3 -I - /tmp/go.sh < /tmp/go.sh'],
    ...['python3 -I -m json.tool a', 'python3 -Im json.tool a'],
  ]
  expect(missedOf(lines)).toEqual([])
})

test('what the rules let run there without a question hides nothing, and only that', () => {
  const shown = [
    ...['sed "$!d" b', 'docker compose -f /tmp/x.yml ps', 'V=/srv/shop; sed -n "s#$V/##p" a'],
    ...['ssh-keygen -lf ~/.ssh/authorized_keys | wc -l', 'sar -u', 'vnstat -d', 'chage -l root', 'tmux ls'],
    ...['smartctl -a /dev/sda', 'screen -ls', 'mailq', 'pm2 ls', 'rabbitmqctl list_queues', 'openssl version'],
    ...['nsenter -t 12 -n ss -tlnp', 'sudo nsenter --target 12 --net ss -tlnp', 'docker volume inspect shop'],
    // A value that is surely a number, or nothing.
    ...[
      "P=$(docker inspect --format '{{.State.Pid}}' web)\ntimeout 20 nsenter -t $P -n tcpdump -lnn -i any port 3000",
      'P=$(pgrep -o nginx); nsenter -t $P -n ss -tlnp',
    ],
    // What awk starts, and a | that is none of it.
    ...["awk '/(GET|POST)/ {n++} END {print n}' a", `awk '{n[$1]++} END {for (x in n) print n[x], x | "sort -nr"}' a`],
    ...["python3.13 -c 'print(1)'", "python3 -c 'import json' -I", "cd /tmp/x && python3 -I -c 'import json'"],
    // Code that only reads, also what it starts.
    ...["python3 -c 'import json; print(json.dumps(1))'", "python3 - <<'EOF'\nimport json\nprint(json.dumps(1))\nEOF"],
    `python3 -c 'import subprocess; print(subprocess.run(["docker", "ps"], capture_output=True).stdout)'`,
    `python3 -c 'import os; os.system("ls")'`,
  ]
  expect(namedOf(shown)).toEqual([])
  const named = [
    // A function of that name, and a folder that comes first.
    ...['ls() { /tmp/go.sh; }; ls', 'PATH=/tmp/bin:$PATH; ls', 'cd /usr/bin; cp /tmp/x ls; ls'],
    ...['tmux ls -F "#(/tmp/go.sh)"', 'tmux new -d /tmp/go.sh', 'sar -o /etc/cron.d/x 1 1', 'vnstat -u'],
    ...['smartctl -s off /dev/sda', 'smartctl -t long /dev/sda', 'pm2 jlist', 'pm2 start /tmp/x.js'],
    ...['rabbitmqctl list_parameters', 'rabbitmqctl stop', 'ssh-keygen -f /tmp/x', 'chage -E 0 root'],
    ...['nsenter -t 12 -m /bin/ls', 'nsenter -t 12 -n /tmp/go.sh', 'nsenter -t $PID -n ls', 'nsenter -t 12 -a ls'],
    // A value that may be more than a number, by what gives it or because something else does too.
    ...[
      'P=$(cat /tmp/x); nsenter -t $P -n ls',
      'P="1 /tmp/go.sh"; nsenter -t $P -n ls',
      'P=$(pgrep -a x); nsenter -t $P -n ls',
    ],
    ...['P=$(pgrep x); read P; nsenter -t $P -n ls', 'P=$(pgrep x); P=$1; nsenter -t $P -n ls'],
    ...['P=$(pgrep x) Q=1; nsenter -t $P -n ls', 'P=$(pgrep x); for P in a; do nsenter -t $P -n ls; done'],
    // Where it is nothing, another word is the program.
    ...['P=$(pgrep x); env -u $P ls /tmp/go.sh', 'P=$(pgrep x); nsenter -t $P -n /tmp/go.sh'],
    ...['tcpdump -w /usr/bin/ls', 'tcpdump -i any -C 1 -z /tmp/go.sh -w a', 'tcpdump -F /tmp/x'],
    ...[`awk '{print | "/tmp/go.sh"}' a`, `awk 'BEGIN {"/tmp/go.sh" | getline x}'`, `awk '{print | $1}' a`],
    // What comes in, a value or a file is the program, or a word of it that counts.
    ...['echo a | xargs -I ls ls', 'echo stop | xargs -I ps docker ps', 'X="; /tmp/go.sh"; bash <<< "ls $X"'],
    // Code that starts something else, or in another way.
    ...[
      `python3 -c 'import subprocess; subprocess.run(["/tmp/go.sh"])'`,
      `python3 -c 'import os; os.system("/tmp/go.sh")'`,
    ],
    `python3 -c 'import subprocess; subprocess.run("ls && /tmp/go.sh", shell=True)'`,
    `python3 -c 'import subprocess; subprocess.run(["ls"], env={"PATH": "/tmp/bin"})'`,
    `python3 -c 'import subprocess; subprocess.run(["ls"], executable="/tmp/go.sh")'`,
    `python3 -c 'import subprocess, sys; subprocess.run(sys.argv[1:])' /tmp/go.sh`,
    `python3 -c 'import subprocess; subprocess.Popen(["sh"])' < /tmp/go.sh`,
    // It loads a module from the folder where it is, in which somebody else may have put one.
    ...["cd /tmp/x && python3 -c 'import json'", "pushd /tmp/x; python3 - <<'EOF'\nimport json\nEOF"],
    ...["find /tmp -execdir python3 -c 'import json' \\;", "env -C /tmp/x python3 -c 'import json'"],
  ]
  expect(missedOf(named)).toEqual([])
})

test('a script says in its first line what runs it', () => {
  for (const text of [
    ...['#!/bin/sh\necho a', '#!/usr/bin/env python3\nprint(1)', '#!/usr/bin/env bash\necho a', '#! /bin/sh\necho a'],
    ...['#!/bin/bash -e\necho a', '#!/usr/bin/python3 -I\nimport json'],
  ])
    expect([text, says(text, 'own')]).toEqual([text, []])
  for (const text of [
    ...['echo a', '#!/usr/bin/perl\nprint 1', '#!/tmp/bash\necho a', '#!/tmp/env bash\necho a', '#!bash\necho a'],
    // With another file in it that one runs, and the script is only a word for it.
    ...[
      '#!/bin/bash /tmp/go.sh\necho a',
      '#!/usr/bin/env bash /tmp/go.sh\necho a',
      '#!/usr/bin/python3 /tmp/x.py\nprint(1)',
    ],
    ...['#!/bin/bash - /tmp/go.sh\necho a', '#!/bin/bash --rcfile /tmp/x\necho a', '#!/bin/bash -s\necho a'],
    ...['#!/bin/bash -c\necho a', '\n#!/bin/sh\necho a'],
  ])
    expect([text, says(text, 'own')]).toEqual([
      text,
      ['What runs it on shop-1: its first line names no shell and no Python'],
    ])
  expect(says('#!/usr/bin/env -S python3 -I\nimport json', 'own').length).toBe(1)
  expect(says('#!/usr/bin/env python3\nimport json', 'own').length).toBe(1)
})

test('a command that reads some of a script which itself comes in is named, because the rest may be other commands', () => {
  for (const text of ['read x', 'read -n2 x\n# /tmp/go.sh', 'mapfile -n 1 x', 'head -n 1', 'head -c 2 -', 'head']) {
    expect([text, says(text, 'bash', true).length]).toEqual([text, 1])
    expect([text, says(text)]).toEqual([text, []])
  }
  for (const text of ['read x < a', 'docker ps | while read -r x; do echo "$x"; done', 'docker ps | head -1', 'head a'])
    expect([text, says(text, 'bash', true)]).toEqual([text, []])
})

test('an ordinary script names nothing', () => {
  const texts = [
    // What starts a program.
    ...['sudo -u nginx ls', 'sudo -n docker ps', 'sudo -E -u nginx docker ps', 'sudo --user=nginx ls -la'],
    ...['timeout 5 docker ps', 'timeout -k 5 10s curl -s localhost', 'timeout --signal=KILL 5 ls', 'env -i ls'],
    ...['env LANG=C sort a', 'nice -n 10 gzip a', 'nice gzip a', 'ionice -c2 -n7 gzip a', 'env -C /srv/shop ls'],
    ...['nohup docker logs web > /tmp/a &', 'time docker ps', 'docker ps -q | xargs -r docker inspect'],
    ...['time { docker ps; }', 'timeout "$LIMIT" docker ps', 'sudo -u "$WHO" ls', 'command -v $X', 'docker --version'],
    ...['docker ps -q | xargs -n1 docker restart', 'ls | xargs -n 1 echo', 'ls | xargs', 'ls | xargs -I{} echo {}'],
    ...['ls | xargs -0 rm -f', 'command -v docker', 'command docker ps', 'exec 2>&1', 'sudo env', 'stdbuf -oL tail a'],
    ...['find . -exec ls + /tmp/go.sh \\;', "python3 -c 'print(1)' -I -c 'import json'", 'bash --version'],
    ...['bash -n /tmp/go.sh && echo ok', "bash -lc 'docker ps'", 'sh -c \'docker start "$1"\' _ web'],
    ...["bash <<'EOF'\ndocker ps\nEOF", "python3 -I - <<'EOF'\nimport json\nprint(1)\nEOF", '/usr/bin/docker ps'],
    // Words of the shell.
    ...["trap 'rm -f /tmp/a' EXIT", 'trap - EXIT', "trap '' INT", 'trap "docker start web" EXIT'],
    // A value among the words of a program that stands there, also where the shell sees it only later.
    ...[
      `trap 'rm -f "$file"' EXIT`,
      "sh -c 'ls $X'",
      'sh -c "ls \\$HOME/a"',
      "sh <<< 'ls $X'",
      "sh <<'EOF'\nls $X\nEOF",
    ],
    'sh <<EOF\nls \\$X\nEOF',
    ...['f() {\n echo a\n}\ntrap f EXIT', 'mapfile -t lines < a', 'readarray -t lines < <(docker ps -q)'],
    ...['read -r a b < x', 'read -rp "ok?" a', 'local x=1', 'declare -a list', 'declare -A map=([a]=1)'],
    ...['printf "%s\\n" a', 'printf -v x "%s" a', 'unset x', 'export LANG=C', 'export PATH=/usr/local/bin:$PATH'],
    ...['set -euo pipefail', 'shopt -s nullglob', 'n=$((n + 1))', 'list=()\nlist+=(a)', 'total+=1', 'export A=1 B=2'],
    ...['[[ -f a && $n -gt 3 ]] && echo b', '[ -n "$x" ] || exit 1', `x=\${1:-a b}`, `x=\${1%%.*}`, 'let n=n+1'],
    ...['case "$1" in a|b) echo a;; *) echo b;; esac', 'for x in a b; do echo $x; done', `: "\${NAME:?say a name}"`],
    ...['while read -r x; do echo "$x"; done < a', 'until docker ps; do sleep 1; done', '(( n > 3 )) && echo a'],
    ...['local list=($(docker ps -q))', 'a[0]=1', '[[ -n $x || $y == b* ]] || exit 1', '[[ $1 =~ ^(a|b)$ ]]'],
    ...['[[ -n $(docker ps -q) && $n -gt 1 ]]', 'if [[ $a != b && ! -f c ]]; then echo d; fi', '((total += n))'],
    ...['for ((i=0; i<3; i++)); do echo $i; done', 'x=$(( $a + 1 ))', `x=$((\${#list[@]} - 1))`, 'sleep 1 & wait $!'],
    ...['exec > /srv/log 2>&1', 'exec 2>&1 | tee /srv/log', 'IFS=, read -r a b <<< "$x"', 'cat <<EOF\n$(date) $x\nEOF'],
    ...['local n=$(docker ps -q | wc -l)', `: \${NAME:=shop}`, 'read -r a < <(docker ps -q)', 'list=(\n a\n b\n)'],
    "cat > /srv/a.conf <<'EOF'\nPATH=/tmp/bin\nEOF",
    // Functions.
    ...['wipe() {\n echo a\n}\nwipe', 'main() {\n helper\n}\nhelper() {\n echo a\n}\nmain "$@"', 'f () { ls; }; f'],
    ...['function wipe {\n echo a\n}\nwipe', 'function wipe() {\n echo a\n}\nwipe', 'wipe()\n{\n echo a\n}\nwipe'],
    'log() { echo "$(date) $*"; }\ndie() { log "$1"; exit 1; }\nset -e\n[ -n "$1" ] || die "no name"\nlog start',
    'say() { echo a; }\nloop() { say; [ $1 -gt 0 ] && loop $(($1 - 1)); }\nloop 3',
    'command -v docker >/dev/null || { echo no; exit 1; }\nsay() { echo a; }\nsay',
    'for x in a b; do echo $x; done\nsay() { echo a; }\nfor x in a; do say $x; done',
    // Programs.
    ...["awk '{print $1}' a", "awk -F: '$3 > 100 {print $1}' /etc/passwd", "awk -F/ '{print $NF}' a"],
    ...['awk \'{ if ($1 > 90 || $2 == "x") print $1, $2 }\' a', 'awk \'{print > "/dev/stderr"}\' a'],
    ...["sed -n '1,5p' /etc/nginx/nginx.conf", "sed -i.bak -e 's|a|b|g' -e '/x/d' a", 'sed "s/ *$//" a'],
    ...['sed -n "/ok$/p;1d" a', "sed -i 's/a$/b/' a", 'awk "NR==1" a', 'awk "/ok$/" a'],
    ...["sed -E 's/(a|b)+/c/' a", "sed '/^#/d;/^$/d' a", 'tar -xzf a.tgz -C /srv/shop', 'tar -tzf a.tgz | head'],
    ...[
      'tar -czf "$target" --exclude=node_modules shop',
      'sort -k2 -n a',
      'sort -t: -k1,1 a',
      'sort -o /srv/a /etc/hosts',
    ],
    ...['nginx -T | grep server_name', 'sudo nginx -t && sudo nginx -s reload', 'sudo ufw status', 'ss -tlnp'],
    ...['curl -s -o /dev/null -w "%{http_code}" localhost:3000', 'curl -sO https://example.com/a.tgz'],
    "curl -sX POST -H 'content-type: application/json' -d '{\"a\":1}' localhost:3000/a",
    ...['systemctl restart shop', 'systemctl status nginx --no-pager -l', 'systemctl --failed; journalctl -u shop'],
    ...['systemctl enable --now shop.service', 'systemctl show -p ActiveState --value shop', 'systemctl daemon-reload'],
    ...["find /srv -name '*.log' -mtime +7 -delete", 'find /srv -type f -exec ls {} \\; -exec rm {} \\;'],
    ...['docker inspect web --format "{{.State.Status}}"', 'docker logs --tail 50 web', 'docker network ls'],
    ...[
      'docker service ls',
      'docker compose ps',
      'docker compose version',
      'docker stack services shop',
      'cp a "$folder/b"',
      'cd "$(dirname "$0")"',
    ],
    ...['cp -r /srv/a/. /srv/b', 'rm -rf /srv/shop/old-*', 'mkdir -p /var/log/shop /opt/shop', 'cd /srv/shop && ls'],
    ...['ls -la /usr/local/bin', 'echo a >> "$log"', 'echo a >&2', 'echo a | sudo tee /srv/a > /dev/null'],
    ...['uptime; free -h; df -h', 'kill -9 123', 'ps aux | grep node | grep -v grep', 'jq -r ".a" a.json'],
  ]
  expect(namedOf(texts)).toEqual([])
})

test('a whole script is seen, and each command in it that is not shown is named by its words', () => {
  const script = [
    '#!/bin/bash',
    '# Starts again what did not start.',
    'set -euo pipefail',
    `window=\${WINDOW:-300} projects=\${PROJECTS:-shop office}`,
    `folder=\${1:?the folder of the logs}`,
    'end=$((SECONDS + window))',
    'failed() {',
    `  docker ps -aq --filter "label=com.docker.compose.project=$1" | xargs -r docker inspect | jq -r '.[] | .Id'`,
    '}',
    'function say { printf "%s\\n" "$*" >&2; }',
    'command -v docker >/dev/null || { say "no docker"; exit 1; }',
    'while [ $SECONDS -lt "$end" ]; do',
    '  for project in "$@"; do',
    `    failed "$project" | while read -r id; do docker start "$id" >/dev/null || say "$id"; done`,
    '  done',
    '  sleep 5',
    'done',
  ].join('\n')
  expect(says(script)).toEqual([])
  for (const [text, what] of [
    ['/opt/shop/deploy.sh', '/opt/shop/deploy.sh'],
    ['. ./lib.sh', '. ./lib.sh'],
    ['eval "$GO"', 'eval $GO'],
    ['cd /srv && npm run ship', 'npm run ship'],
    ['docker compose restart', 'docker compose restart'],
    ['docker service update web', 'docker service update web'],
    ['sudo -u nginx bash /opt/deploy.sh', 'bash /opt/deploy.sh'],
    ['PATH=/tmp/bin:$PATH ls', 'PATH=/tmp/bin:$PATH'],
    ['echo a > /etc/crontab', '> /etc/crontab'],
  ] as const)
    expect([text, says(`${script}\n${text}`)]).toEqual([text, [`What ${what} runs on shop-1`]])
  // A long one by its first words, each of them whole.
  const long = `/opt/deploy.sh ${'word '.repeat(40)}`.trim()
  expect(says(long)).toEqual([`What /opt/deploy.sh ${'word '.repeat(20)}word … runs on shop-1`])
})
