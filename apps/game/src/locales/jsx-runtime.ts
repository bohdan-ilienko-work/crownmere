import { jsx as renderOne, jsxs as renderMany } from "react/jsx-runtime";
import { localizeElement } from "./element-text";

export { Fragment } from "react/jsx-runtime";
export type { JSX } from "react/jsx-runtime";

export const jsx: typeof renderOne = (type, props, key) => renderOne(type, localizeElement(type, props), key);
export const jsxs: typeof renderMany = (type, props, key) => renderMany(type, localizeElement(type, props), key);
