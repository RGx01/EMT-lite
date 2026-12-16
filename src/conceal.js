// An account number on the page, blurred until clicked, so a screenshot does not give it away.
// While hidden the page holds a stand-in of the usual shape, not the number: a blur alone can be
// undone for text whose shape is known, and the number would still be there to copy.

export const STAND_IN = 'A-0000ABC7';

/** A button that shows `value` on a click and hides it on the next. It starts hidden, each time. */
export function concealed(value, what = 'account number', doc = document) {
  const b = doc.createElement('button');
  b.type = 'button';
  let shown = false;
  const draw = () => {
    b.className = shown ? 'conceal shown' : 'conceal';
    b.textContent = shown ? value : STAND_IN;
    b.title = `${shown ? 'Hide' : 'Show'} the ${what}`;
    // hidden, the label speaks for the stand-in; shown, it carries the number itself
    b.setAttribute('aria-label', shown ? `${value}. Hide the ${what}` : `Show the ${what}`);
  };
  b.addEventListener('click', () => { shown = !shown; draw(); });
  draw();
  return b;
}
