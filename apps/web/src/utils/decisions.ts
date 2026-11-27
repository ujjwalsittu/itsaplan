// Options are answered with a button, no options with a text box.
export function decisionAnswerMode(options: string[]): 'options' | 'text' {
  return options.length > 0 ? 'options' : 'text';
}
