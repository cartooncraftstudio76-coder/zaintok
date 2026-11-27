# Zaintok Starter v0.1

A responsive React + TypeScript + Vite frontend preview for the Zaintok AI Website Intelligence Platform.

## Run locally
1. Install Node.js (LTS).
2. In this folder, run `npm install`.
3. Run `npm run dev`.

## Build
Run `npm run build`. The deployable static files are created in `dist/`.

## Current scope
This is a frontend starter only. It includes the dashboard shell, navigation, responsive styling, and a website URL input demo. It does **not** yet include authentication, a crawler, database, live scans, AI diagnosis, repair execution, monitoring, billing, or backend integrations. The website connection field is a UI preview and does not connect to a real website.

Cloudflare Pages build settings:
- Framework preset: Vite
- Build command: `npm run build`
- Build output directory: `dist`
