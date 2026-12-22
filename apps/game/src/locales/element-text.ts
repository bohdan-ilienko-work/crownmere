import { Fragment } from "react";
import { currentLanguage } from "./language";
import { translate } from "./messages";

const textAttributes = ["aria-label", "aria-description", "aria-valuetext", "alt", "title", "placeholder", "label"];

function localizeChildren(value: unknown): unknown {
  if (typeof value === "string") return translate(value);
  if (!Array.isArray(value)) return value;
  const children = value.map(localizeChildren);
  return children.some((child, index) => child !== value[index]) ? children : value;
}

/** Localize rendered text and accessible names without changing game data, values or callbacks. */
export function localizeElement(type: unknown, raw: unknown) {
  if (!raw || typeof raw !== "object" || currentLanguage() === "ru" || (type !== Fragment && typeof type !== "string")) return raw;
  const props = raw as Record<string, unknown>;
  if (props.translate === "no") return props;
  const children = localizeChildren(props.children);
  let localized = children === props.children ? props : { ...props, children };
  for (const key of textAttributes) {
    const value = props[key];
    if (typeof value !== "string") continue;
    const label = translate(value);
    if (label === value) continue;
    if (localized === props) localized = { ...props };
    localized[key] = label;
  }
  return localized;
}
