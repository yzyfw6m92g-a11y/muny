import { render } from "preact";

function Quick() {
  return <main>{__APP_NAME__}</main>;
}

render(<Quick />, document.getElementById("app")!);
