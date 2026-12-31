import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Lets a phone on the local network load dev assets and hot reload
  // (npm run dev, then open http://<this Mac's LAN IP>:3000).
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*"],
  // The Agent SDK spawns the Claude Code binary, which it finds with a dynamic
  // require.resolve. Keep the SDK unbundled and ship the Linux binary explicitly.
  serverExternalPackages: ["@anthropic-ai/claude-agent-sdk"],
  outputFileTracingIncludes: {
    // The chat also reads the app's design docs (get_app_docs, lib/brain-app.ts), and
    // its map and source (lib/app-map.ts).
    "/api/brain": ["./node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/**", "./docs/*.md", "./generated/app-map.json", "./app/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
    // The morning call runs Claude after a sync, or when the app opens and
    // it isn't made yet (/api/daily-call: missing here Dec 5-13, 2026, so
    // every call made on open fell back to the rules).
    "/api/daily-call": ["./node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/**"],
    "/api/cron/health-sync": ["./node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/**"],
    "/api/health/auto-sync": ["./node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/**"],
    // Wind-downs and check-ins are written by Claude when they're due.
    "/api/cron/reminders": ["./node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/**"]
  }
};

export default nextConfig;
