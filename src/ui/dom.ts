import { type Accessor, createEffect, createRoot, onCleanup } from 'solid-js';

// h() and mount(): plain function calls building DOM nodes, with reactive props and text children
// driven by SolidJS effects.
type TextValue = string | number | null | undefined;
export type Child = Node | TextValue | Accessor<TextValue> | readonly Child[];
type Props = Record<string, unknown>;

function setProperty(element: HTMLElement, key: string, value: unknown): void {
  if (key === 'className') key = 'class';
  if (key in element && !key.includes('-')) {
    Reflect.set(element, key, value);
  } else if (value === null || value === undefined || value === false) {
    element.removeAttribute(key);
  } else {
    element.setAttribute(key, value === true ? '' : String(value));
  }
}

function appendChild(parent: Node, child: Child): void {
  if (child === null || child === undefined) return;
  if (Array.isArray(child)) {
    for (const item of child) appendChild(parent, item);
  } else if (child instanceof Node) {
    parent.appendChild(child);
  } else if (typeof child === 'function') {
    const text = document.createTextNode('');
    parent.appendChild(text);
    createEffect(() => {
      text.data = String(child() ?? '');
    });
  } else {
    parent.appendChild(document.createTextNode(String(child)));
  }
}

export function h<Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  props: Props | null,
  ...children: Child[]
): HTMLElementTagNameMap[Tag] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (/^on[A-Z]/.test(key) && typeof value === 'function') {
      const event = key.slice(2).toLowerCase();
      const listener = value as EventListener;
      element.addEventListener(event, listener);
      onCleanup(() => element.removeEventListener(event, listener));
    } else if (typeof value === 'function') {
      createEffect(() => setProperty(element, key, value()));
    } else {
      setProperty(element, key, value);
    }
  }
  for (const child of children) appendChild(element, child);
  return element;
}

export function mount(component: () => Node, target: Element): () => void {
  return createRoot(dispose => {
    const node = component();
    target.replaceChildren(node);
    return () => {
      dispose();
      node.parentNode?.removeChild(node);
    };
  });
}
