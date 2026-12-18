# Architecture

SARPRAS UNIKHAMS is an existing React + TypeScript + Vite frontend with an Express server layer. The server owns authentication, authorization, operational mutations, audit logging, backup validation, and Supabase/local fallback persistence. The interface uses a dark emerald glass dashboard with amber action emphasis, responsive sidebar navigation, role-aware views, and status-driven workflows.

The permanent deployment keeps the existing application behavior, uses the managed WebDev server runtime, and serves the production Vite build from the Express container. Production data must be stored in Supabase/managed database rather than demo seed fallback.
