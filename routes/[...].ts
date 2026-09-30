import { HttpError } from "@udibo/juniper";

export function loader(): never {
  throw new HttpError(404, "Page not found");
}
