// The app and `vecdo` import this before anything else, so that no signal opens a debugger in them from their first
// moment on: also not while the rest of their code loads.
import { refuseDebuggerSignal } from './no-debugger.ts'

refuseDebuggerSignal()
