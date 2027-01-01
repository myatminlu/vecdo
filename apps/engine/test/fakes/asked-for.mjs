/**
 * What the user asks for in a message. It stands behind what Vecdo tells the agent of work that they had stopped, and
 * before that of a turn which only answered them then. In a file of its own, because the journey on Windows
 * (apps/desktop/scripts/win-journey) runs the fakes where no package is.
 */
export const askedFor = (said) => said.replace(/^(\(The user had [^)]*\)\n\n)?(\(Vecdo, the app: at [^)]*\)\n\n)?/, '')
