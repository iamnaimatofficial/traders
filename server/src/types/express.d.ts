declare global {
  namespace Express {
    /** Set by the `authenticate` middleware; present on every protected route. */
    interface Request {
      user?: {
        id: string;
        name: string;
        phone: string | null;
        email: string | null;
        /** The role held, for display and logging. Never for a gate — use `permissions`. */
        role: { id: string; slug: string; name: string };
        /** Permission keys granted by that role, resolved on this request. */
        permissions: string[];
      };
    }
  }
}

export {};
