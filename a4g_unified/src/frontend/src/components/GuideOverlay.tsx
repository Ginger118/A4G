import {useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import type {ReactNode} from 'react';
import {createPortal} from 'react-dom';
import './guide-overlay.css';

type Props = {
  target: string | null;
  title: string;
  body: string;
  step: string;
  actions?: ReactNode;
  onExit: () => void;
  exitLabel?: string;
  modal?: boolean;
};

type Rect = {left: number; top: number; right: number; bottom: number};
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

function screenRect(): Rect {
  const screen = window.visualViewport;
  const left = screen?.offsetLeft ?? 0, top = screen?.offsetTop ?? 0;
  return {left, top, right:left+(screen?.width ?? document.documentElement.clientWidth),
    bottom:top+(screen?.height ?? document.documentElement.clientHeight)};
}

// A goal or an input can sit in its own scrolling pane. Only outline the portion on screen.
function visiblePart(el: HTMLElement, view: Rect): Rect | null {
  if (!el.isConnected || !el.getClientRects().length || el.closest('[hidden], [inert]')) return null;
  const box = el.getBoundingClientRect();
  let left = Math.max(view.left, box.left), right = Math.min(view.right, box.right);
  let top = Math.max(view.top, box.top), bottom = Math.min(view.bottom, box.bottom);
  for (let parent: HTMLElement | null = el; parent; parent = parent.parentElement) {
    const css = getComputedStyle(parent);
    if (css.visibility === 'hidden' || css.visibility === 'collapse' || css.display === 'none' ||
      css.contentVisibility === 'hidden' || Number(css.opacity) === 0) return null;
    if (parent === el || parent === document.body || parent === document.documentElement) continue;
    const clipX = css.overflowX !== 'visible', clipY = css.overflowY !== 'visible';
    if (!clipX && !clipY) continue;
    const container = parent.getBoundingClientRect();
    if (clipX) {
      left = Math.max(left, container.left + parent.clientLeft);
      right = Math.min(right, container.left + parent.clientLeft + parent.clientWidth);
    }
    if (clipY) {
      top = Math.max(top, container.top + parent.clientTop);
      bottom = Math.min(bottom, container.top + parent.clientTop + parent.clientHeight);
    }
  }
  return right-left >= 2 && bottom-top >= 2 ? {left, top, right, bottom} : null;
}

export function placeGuide(view: Rect, anchor: Rect | null, cardHeight: number) {
  const inset = 10, gap = 10;
  const left = view.left + inset, top = view.top + inset;
  const right = view.right - inset, bottom = view.bottom - inset;
  const width = Math.max(1, Math.min(300, right - left));
  const maxHeight = Math.max(1, bottom - top);
  const height = Math.min(cardHeight, maxHeight);
  if (!anchor) return {left:right-width, top:bottom-height, width, maxHeight};
  const x = clamp((anchor.left + anchor.right - width) / 2, left, right-width);
  const y = clamp((anchor.top + anchor.bottom - height) / 2, top, bottom-height);
  const below = Math.max(0, bottom - anchor.bottom - gap);
  const above = Math.max(0, anchor.top - gap - top);
  if (below >= height) return {left:x, top:anchor.bottom+gap, width, maxHeight:below};
  if (above >= height) return {left:x, top:anchor.top-gap-height, width, maxHeight:above};
  if (right-anchor.right-gap >= width) return {left:anchor.right+gap, top:y, width, maxHeight};
  if (anchor.left-left-gap >= width) return {left:anchor.left-gap-width, top:y, width, maxHeight};
  if (Math.max(below, above) >= 76) return below >= above
    ? {left:x, top:anchor.bottom+gap, width, maxHeight:below}
    : {left:x, top, width, maxHeight:above};
  // A full-screen graph may occupy every side. Use a corner furthest from its centre.
  return {left:anchor.left+anchor.right <= left+right ? right-width : left,
    top:anchor.top+anchor.bottom <= top+bottom ? bottom-height : top, width, maxHeight};
}

function GuideText({title, body, step, titleId, bodyId}: Pick<Props,'title'|'body'|'step'> & {titleId:string;bodyId:string}) {
  return <div className="a4g-guide-copy" aria-live="polite" aria-atomic="true">
    {step && <span className="a4g-guide-step">{step}</span>}
    <h2 id={titleId}>{title}</h2><p id={bodyId}>{body}</p>
  </div>;
}

function GuideActions({actions, onExit, exitLabel='退出引导'}: Pick<Props,'actions'|'onExit'|'exitLabel'>) {
  return <div className="a4g-guide-actions">{actions}
    <button type="button" className="a4g-guide-exit" onClick={onExit}>{exitLabel}</button>
  </div>;
}

function Welcome(props:Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId(), bodyId = useId();
  useLayoutEffect(() => {
    const element = dialog.current!;
    const previous = document.activeElement;
    element.showModal();
    return () => {
      element.close();
      if (previous instanceof HTMLElement && previous.isConnected && document.activeElement === document.body)
        previous.focus({preventScroll:true});
    };
  }, []);
  return createPortal(<dialog ref={dialog} className="a4g-guide-welcome" data-guide-overlay=""
    aria-labelledby={titleId} aria-describedby={bodyId}
    onCancel={event=>{event.preventDefault(); props.onExit();}}>
    <GuideText {...props} titleId={titleId} bodyId={bodyId}/>
    <GuideActions {...props} exitLabel={props.exitLabel ?? '跳过引导'}/>
  </dialog>, document.body);
}

type Position = ReturnType<typeof placeGuide>;
type Layout = {host: HTMLElement; element: HTMLElement | null; ring: Rect | null; card: Position};
const rectKeys = ['left','right','top','bottom'] as const;
function same(a:Layout|null, b:Layout) {
  return a && a.host === b.host && a.element === b.element &&
    rectKeys.every(k=>a.ring?.[k] === b.ring?.[k]) &&
    a.card.left === b.card.left && a.card.top === b.card.top &&
    a.card.width === b.card.width && a.card.maxHeight === b.card.maxHeight;
}

function Anchored(props:Props) {
  const {target} = props;
  const titleId = useId(), bodyId = useId();
  const panel = useRef<HTMLElement>(null);
  const [layout, setLayout] = useState<Layout|null>(null);

  useLayoutEffect(() => {
    let frame = 0, disposed = false;
    const observed = new Set<Element>();
    const resize = new ResizeObserver(schedule);
    function schedule() {
      if (!disposed && !frame) frame = requestAnimationFrame(measure);
    }
    function measure() {
      frame = 0;
      const view = screenRect();
      const dialog = document.activeElement?.closest<HTMLDialogElement>('dialog:modal') ??
        Array.from(document.querySelectorAll<HTMLDialogElement>('dialog:modal')).at(-1);
      const host = dialog ?? document.body;
      let element: HTMLElement|null = null, ring: Rect|null = null;
      if (target) {
        // The active native dialog makes controls elsewhere on the page inert.
        try {
          for (const match of host.querySelectorAll<HTMLElement>(target)) {
            if (!(match instanceof HTMLElement)) continue;
            const part = visiblePart(match, view);
            if (part) {element = match; ring = part; break;}
          }
        } catch { /* An unavailable selector leaves the guide dismissible. */ }
      }
      const nextObserved = new Set<Element>([document.documentElement]);
      for (let parent:HTMLElement|null = element; parent; parent = parent.parentElement) nextObserved.add(parent);
      if (panel.current) nextObserved.add(panel.current);
      for (const el of observed) if (!nextObserved.has(el)) {resize.unobserve(el); observed.delete(el);}
      for (const el of nextObserved) if (!observed.has(el)) {resize.observe(el); observed.add(el);}
      const height = panel.current ? panel.current.scrollHeight + 2 : 144;
      let card = placeGuide(view, ring, height);
      if (dialog && ring) {
        const bounds = dialog.getBoundingClientRect();
        const outer = placeGuide(view, bounds, height);
        const h = Math.min(outer.maxHeight, height);
        if (outer.maxHeight >= Math.min(height, 112) &&
          (outer.left+outer.width <= bounds.left || outer.left >= bounds.right ||
           outer.top+h <= bounds.top || outer.top >= bounds.bottom)) card = outer;
      }
      const next = {host, element, ring, card};
      setLayout(old=>same(old,next)?old:next);
    }
    const dom = new MutationObserver(records=>{
      if (records.some(record=>!(record.target instanceof Element) || !record.target.closest('[data-guide-overlay]'))) schedule();
    });
    dom.observe(document.body, {subtree:true, childList:true, attributes:true,
      attributeFilter:['open','hidden','inert','class','style','aria-expanded','data-guide-record','data-guide']});
    document.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('scroll', schedule);
    measure(); schedule();
    return () => {
      disposed = true; cancelAnimationFrame(frame); resize.disconnect(); dom.disconnect();
      document.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('scroll', schedule);
    };
  }, [target, props.title, props.body, props.step]);

  const element = layout?.element;
  useEffect(() => {
    if (!element) return;
    const ids = (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
    if (!ids.includes(bodyId)) element.setAttribute('aria-describedby', [...ids, bodyId].join(' '));
    return () => {
      const rest = (element.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(id=>id && id !== bodyId);
      if (rest.length) element.setAttribute('aria-describedby',rest.join(' '));
      else element.removeAttribute('aria-describedby');
    };
  }, [element, bodyId]);

  if (!layout) return null;
  const {ring, host, card} = layout;
  return createPortal(<>
    {ring && <div className="a4g-guide-ring" data-guide-overlay="" aria-hidden="true"
      style={{left:ring.left,top:ring.top,width:ring.right-ring.left,height:ring.bottom-ring.top}}/>}
    <aside ref={panel} className="a4g-guide-panel" data-guide-overlay="" data-anchored={Boolean(ring)}
      style={card} aria-labelledby={titleId} onKeyDown={e=>{
        if (e.key==='Escape' && !e.defaultPrevented) {
          e.preventDefault(); e.stopPropagation(); props.onExit();
        }
      }}>
      <GuideText {...props} titleId={titleId} bodyId={bodyId}/>
      <GuideActions {...props}/>
    </aside>
  </>,host);
}

export default function GuideOverlay(props:Props) {
  return props.modal ? <Welcome {...props}/> : <Anchored {...props}/>;
}
