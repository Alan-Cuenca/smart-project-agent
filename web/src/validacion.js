import { z } from 'zod';

// Zod compila código para ir más rápido, y la política de seguridad de la web lo prohíbe.
z.config({ jitless: true });
