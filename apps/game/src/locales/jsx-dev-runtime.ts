import { jsxDEV as render } from "react/jsx-dev-runtime";
import { localizeElement } from "./element-text";

export { Fragment } from "react/jsx-dev-runtime";
export type { JSX } from "react/jsx-dev-runtime";

export const jsxDEV: typeof render = (type, props, key, isStaticChildren, source, self) =>
  render(type, localizeElement(type, props), key, isStaticChildren, source, self);
