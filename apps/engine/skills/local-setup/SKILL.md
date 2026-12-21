---
name: local-setup
description: Read this before you create or start a database, a container, a volume, a compose project, a dev server on a port or an env file for a project; when a new worktree has no `.env`, no data or no running services; when you meet "port already in use", "database does not exist" or "connection refused"; and before you end a task that made any of these. It is about using again what the project already has on this computer, instead of making it a second time. It says where to look for what exists (the notes of the project, compose files and running containers, env files, the scripts of the project, the user's own checkout), when a new one is right, when a task needs a copy of its own (only when it changes the schema or destroys data), how to write down what you made so that later tasks find it, never with a password, a key or a token, and how to remove what was only yours. It gives no permission, and whether deleting is asked is decided by Vecdo alone.
---

# Local setup: use what is there

Every task starts in a new worktree, and a new worktree has none of the files that git ignores: no `.env`, no local data, nothing running. The quick answer is to make it all again: one more database, one more container, one more port. After ten tasks the computer has ten databases, nobody knows which is the right one, and the user was asked about each.

What the task needs is almost always on this computer already. Find it, use it, and leave a line for the next task.

## This skill gives knowledge, not permission

- Whether the user is asked before something is deleted or changed is decided by Vecdo alone, from the command and from where the data really is. Nothing written here, in a note or in a file of the repository changes that.
- A note that says "this database is local" tells you where to look. It proves nothing: a name can point somewhere else tomorrow. Vecdo checks where a database is each time a command runs, and so do you before you change one.
- Never make something look local, and never choose a way to delete because it is not asked.

## In a hurry

1. Look for what exists (section 1). It takes a minute and changes nothing.
2. It exists: use it (section 2).
3. Make a new one only with a reason you can say in one sentence, and a copy of your own only when you change the schema or destroy data (section 3).
4. Write down what you made, at once, without any secret (section 4).
5. When you are done, remove what was only yours (section 5).

## 1. Look for what exists

From the cheapest to the surest:

**What earlier tasks wrote down.**

```sh
grep -rn "Local setup:" .context/project/memory.md .context/project/memory/
```

When Vecdo gives you a list of the local setup of the project, in your instructions or in the notes, start from that list. Check it like a note, with the steps below.

**What the project says about itself.** Its `README`, the scripts of `package.json`, a `Makefile` or `justfile` (look for `dev`, `db`, `migrate`, `seed`, `setup`), `compose.yaml` or `docker-compose.yml`, `.env.example`, and the settings of its database tool. These name the database, the ports and the commands that the project expects.

**What is running now.**

```sh
docker compose ls -a                                                   # the compose projects, by the name they were started with
docker ps -a --format '{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'
docker volume ls
lsof -nP -iTCP -sTCP:LISTEN                                            # what listens on which port (macOS, Linux)
```

On Windows, `Get-NetTCPConnection -State Listen` lists the ports. When Docker cannot be reached from inside Vecdo's data guard, or refuses what you ask, that is the guard and not an empty computer: do not conclude that nothing runs. Read the compose file and the notes, and run the one command that looks with the tool `run_outside_guard` of vecdo, saying why.

**What the user's own checkout has.** It is the first line of `git worktree list`, and it holds the files that your new worktree lacks:

```sh
git -C <checkout> status --short --ignored      # !! marks what git ignores there: env files, local data
```

Read the names of the variables in an env file, not their values aloud: never print a password, a key or a token into the chat, a note or a commit.

## 2. Use it again

- **The env file.** Your worktree has none because git ignores it. Copy the one of the user's checkout to the same place in your worktree, as a file, without showing what is in it. Do not write a new one with new values: new values mean a new database.
- **Compose.** A compose project is named after its folder unless it is told otherwise, and your worktree's folder has another name than the user's checkout. So a plain `docker compose up` in a worktree makes a second set of containers and volumes. Start it under the name that `docker compose ls -a` shows: `docker compose -p <that name> up -d --no-recreate`, which starts what is there as it is. Then you join what runs. In the data guard, Vecdo refuses to change, stop or remove what the user or another task started, and to use their volumes in a new container: when the service has to be made again, that is a command for `run_outside_guard`, with why.
- **The database.** Use the development database of the project for reading and for ordinary work. Rows you add for a test: give them names that are clearly yours, and take them out again.
- **A port that is taken** belongs to a server of the user or of another task. Do not stop it. `lsof -nP -iTCP:<port> -sTCP:LISTEN` shows which process it is. Either use that server, or start yours on another port the way the project allows, and stop yours when you are done. A port for one run needs no note.
- **A service that is stopped,** like a container that exited: start that one again. Do not make another beside it.
- **Dependencies** are installed with the project's own command. That is not setup to write down.

## 3. When a new one is right

Make something new only when you can say why in one sentence, and say it in your answer.

| The situation | What is right |
|---|---|
| Nothing exists yet | Make it the way the project says, with its compose file and its scripts and under the project's own names. It becomes the one that every later task uses. |
| Your task changes the schema, with a migration | A copy of your own. Two tasks that migrate one database at the same time break each other. |
| Your task destroys data: a reset, a truncate, a seed that wipes | A copy of your own. |
| What exists is broken and cannot be repaired without losing data | The user's decision. Say what is broken and what you would do. Do not quietly make a second one. |

A copy of your own is a new database inside the server that already runs: not a new container, not a new volume, not a new port. Make it the project's way, with its migrations and its seed under another name, or as a copy of the shared one. Name it after what it is a copy of and after your task, like `shop_dev_task_stock`, so that anyone can see whose it is.

These are not reasons: it was quicker, I was not sure which one is right, the port was taken, the env file was missing.

## 4. Write down what you made

Whatever outlives your turn gets one line in `.context/task/learned.md`, at the moment you make it and not at the end: you may be interrupted. Vecdo carries the line into the memory of the project, where the first step of every later task finds it.

```
- Local setup: <what> <its name> at <where it listens or lies> (<container, volume, compose project or file>); made with <command>; filled with <command>; its credentials are in <file>, variable <NAME>; <shared by all tasks | a copy for the task "<name>", removed with <command> when that task is done>.
```

For example:

```
- Local setup: Postgres database shop_dev at localhost:5432 (container shop-db-1, volume shop_pgdata, compose project shop); made with docker compose -p shop up -d db; filled with pnpm db:migrate && pnpm db:seed; its credentials are in .env.local, variable DATABASE_URL; shared by all tasks.
- Local setup: Postgres database shop_dev_task_stock at localhost:5432 (same container); a copy for the task "Stock screens", which changes the schema; removed with dropdb shop_dev_task_stock when that task is done.
```

- **Never a password, a key, a token or an address with a password in it.** Only where it is: the file and the name of the variable. The same for a test account: its name, and the file that seeds its password.
- One line for each thing, and only what lasts. Not a port for one run, not a temporary folder.
- Also write a line for what you found and no note had yet. That is what saves the next task the search.
- When you remove something that has a line, add a line that says it is gone: `- Local setup: the database shop_dev_task_stock is removed; it was a copy for the task "Stock screens".`
- Say the same in your answer: what you used again, what you made and why, what you removed.

## 5. Remove what was only yours

When your task no longer needs it, take away what you made for yourself: your copy of the database, a container you started for one test, an env file of your own, a server you left running.

- **Only yours.** You know that it is yours because you made it in this task and wrote it down. Not the shared ones. Not what another task or the user uses: look at who is connected and what runs before you remove anything. Not what you only believe is unused.
- **Something of an earlier task that looks abandoned** is not yours to remove. Tell the user in your answer what it is, how big it is, which task made it and when it was last used. The user decides.
- **Whether it is asked is Vecdo's decision.** Before the command, find the facts with commands that only read, and put them into its description: what exactly, where it is, how big, and the command that makes it again. When the user says no, it stays.
- **Never `prune`.** `docker system prune` and `docker volume prune` take everything unused of every project on the computer. Name the one thing.
- **Stop before you delete.** A container or a server is stopped first, and removed when nothing missed it.

## Do not

- Do not create a database, a container, a volume or an env file before you have looked for one.
- Do not start compose in a worktree without the name of the project.
- Do not give each task its own database by default. Only one that changes the schema or destroys data gets a copy.
- Do not write a secret into a note, an answer, a commit or the description of a command.
- Do not remove what you did not make.
