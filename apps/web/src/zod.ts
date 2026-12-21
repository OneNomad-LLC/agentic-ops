import { z } from "zod";

// The page's security policy forbids building code from text, which zod would otherwise try for every schema.
z.config({ jitless: true });
