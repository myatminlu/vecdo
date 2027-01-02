import { expect, test } from 'vitest'
import { changesThere } from '../src/changes-there.ts'

// What surely changes something on a server, by the words of a program. No reader of a line takes that away, so each that
// is missing here would be left to them, and each too many is asked as before. Nothing of it runs.

const changes = (line: string) => {
  const [program = '', ...args] = line.split(' ')
  return changesThere(program, args)
}

test('a program that changes something is known by its words, wherever these stand', () => {
  const lines = [
    ...['systemctl restart shop', 'systemctl --user --now disable shop', 'service nginx reload'],
    ...['docker stop web', 'docker container rm web', 'docker compose -p shop up -d', 'docker-compose down'],
    ...['docker network connect shop web', 'podman volume prune -f', 'kubectl -n prod rollout restart deploy/web'],
    ...['helm upgrade web ./chart', 'apt-get -y install jq', 'npm --prefix /srv/shop ci', 'pip3 install x'],
    ...['git -C /srv/shop pull', 'git stash', 'pm2 reload all', 'supervisorctl restart shop', 'nginx -s reload'],
    ...['caddy reload', 'iptables -A INPUT -j DROP', 'ufw allow 80', 'nft -f /etc/x', 'sysctl -w vm.swappiness=1'],
    ...['sysctl vm.swappiness=1', 'timedatectl set-timezone UTC', 'journalctl --vacuum-time=1d', 'crontab -'],
    ...['kill -9 12', 'pkill node', 'reboot', 'cp a b', 'mv a b', '/usr/bin/touch a', 'chmod 600 a', 'tee a'],
    ...['sed -i s/a/b/ x', 'sed -i.bak s/a/b/ x', 'perl -i -pe 1 x', 'certbot renew', 'useradd web', 'rsync a b'],
    // What writes a file, or puts one in the place of another.
    ...['gzip a', 'unxz a.xz', 'tar -xzf a.tgz -C /srv', 'tar xzf a.tgz', 'tar -czf /srv/a.tgz b', 'tar cf a.tar b'],
    ...['tar --extract --file=a.tar', 'tar -c --file=a.tar b', 'sort -o a a', 'sort -uo a a', 'sort --output=a a'],
    ...['shuf -o a a', 'tree -o a', 'uniq a b', 'curl -o a http://localhost', 'curl -sSo/srv/a http://localhost'],
    ...['curl -O http://localhost/a', 'curl -sO http://localhost/a', 'curl -c jar http://localhost'],
    ...['curl --output=../a http://localhost', 'curl -o /tmp/../etc/a http://localhost', 'curl -D a http://localhost'],
    // What the system says of itself, and by which name and time it goes.
    ...['hostname shop-2', 'hostname -F a', 'date -s 10:00', 'date --set=10:00', 'date 010112002027', 'dmesg -C'],
    ...['dmesg --clear', 'ss -K dst 10.0.0.1'],
    // What a page gets, or is asked for more than to show itself.
    ...['curl -d a=b http://localhost', 'curl -sSda=b http://localhost', 'curl --data-binary @a http://localhost'],
    ...['curl -X POST http://localhost', 'curl -sXDELETE http://localhost', 'curl --request=PATCH http://localhost'],
    ...['curl -F a=@b http://localhost', 'curl -T a http://localhost', 'curl --json {} http://localhost'],
    ...[
      'wget --post-data=a http://localhost',
      'wget --method=PUT http://localhost',
      'curl -X $METHOD http://localhost',
    ],
  ]
  expect(lines.filter((line) => !changes(line))).toEqual([])
})

test('awk changes a file only where its program names one', () => {
  for (const program of ['{print > "/srv/a"}', '{print >> "a"}', 'END {printf "%s", x >"/srv/a"}'])
    expect([program, changesThere('awk', [program, 'b'])]).toEqual([program, true])
  for (const program of ['$1 > 5', '$1 > 5 {print "a"}', '{print > "/dev/stderr"}', '{print $1}', '{print > "/tmp/a"}'])
    expect([program, changesThere('awk', [program, 'b'])]).toEqual([program, false])
})

test('one that only shows something, or that nobody knows, is not said to change it', () => {
  const lines = [
    ...['systemctl status shop', 'systemctl list-units --failed', 'docker ps -a', 'docker compose logs web'],
    ...['docker inspect web', 'kubectl get pods', 'git log --oneline', 'pm2 ls', 'nginx -T', 'sysctl vm.swappiness'],
    ...['journalctl -u shop', 'sed -n 1,9p a', 'sed s/a/-i/ a', 'ufw status', 'iptables -L -n', 'apt list'],
    ...['curl -s http://localhost', 'curl -o /dev/null http://localhost', 'curl -X GET http://localhost'],
    ...['curl -XHEAD http://localhost', 'curl -A dFT http://localhost', 'curl -HX-Data:1 http://localhost'],
    ...['wget -qO- http://localhost', 'wget --method=GET http://localhost', './cleanup.sh', 'shopctl report'],
    ...['tar -tzf a.tgz', 'tar tf a.tar', 'tar -xOf a.tgz b', 'tar -czf - a', 'tar c a', 'sort -k1,1 a', 'uniq -c a'],
    ...['curl -so /tmp/a http://localhost', 'curl -D - -o /dev/null http://localhost', 'curl -m 5 http://localhost/O'],
    ...['hostname -I', 'hostname', 'date +%s', 'date -u -d yesterday +%F', 'dmesg -T', 'ss -tlnp', 'tree -L 2 /srv'],
  ]
  expect(lines.filter(changes)).toEqual([])
})
