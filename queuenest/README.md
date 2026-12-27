# QueueNest

QueueNest is a standalone helpdesk dashboard prototype with its own name, icon mark, source, package manifest, configuration and browser-local demo data. It does not connect to DeskFlow or the parent workspace's Supabase project.

## Run locally

```sh
npm install
npm run dev
```

## Demo behavior

Tickets and the demo session are stored in this browser's `localStorage`. This keeps the prototype independent and lets the queue, filters, ticket status and new-ticket form work without a service. Browser-local storage is not a production database or secure authentication system. Before production use, connect QueueNest to its own backend, database, identity provider and deployment environment.

## Build

```sh
npm run build
npm run preview
```
