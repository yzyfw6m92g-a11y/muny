import { render } from "preact";

function App() {
  return <main style={{ padding: "48px", fontFamily: "sans-serif" }}>{__APP_NAME__}</main>;
}

render(<App />, document.getElementById("app")!);
