// Node starts its debugger on the signal SIGUSR1, which any process of the user can send, also one of a task, and could
// then read the keys in the memory of this program. A listener of its own keeps the debugger off. Imported before
// anything else, so that it is there before any other code of the program runs.
if (process.platform !== 'win32') process.on('SIGUSR1', () => {})

export {}
