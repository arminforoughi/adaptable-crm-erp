# Adaptable CRM and ERP

A clickable prototype of one CRM/ERP that reshapes itself for each client: branding, menu, roles, fields, sales stages, wording and home screen. All companies, people and figures are sample data.

## Run it

Open `index.html` in a browser. There is nothing to install or build. Fonts load from Google Fonts, so the first load needs a connection.

- **Play demo** in the top bar runs a guided walkthrough. Adding `#demo` to the address starts it on load.
- **Customize** changes the current client's workspace live.
- **+ New client** creates a workspace from a template.

`crm-demo.mp4` is a two-minute narrated video of the walkthrough. The voice is synthetic (Kokoro).

## How it is built

Everything is in `index.html`, in plain HTML, CSS and JavaScript.

| Part | What it holds |
|---|---|
| `SEED` | The three sample clients, each a setup (`cfg`) plus mock data |
| `V`, `WG` | Screens and home blocks |
| `PT` | The Customize panel |
| `A` | Actions, such as creating an order or invoice |
| `DEMO` | The guided walkthrough's steps |

Each client is a setup object read by the same shared code. **View setup file** in Customize shows it.

## Not built yet

There is no login, server or shared database. Changes are saved only in the viewer's browser, and roles only hide menus, so they are not a security control.
