// node --import ./test/roaster/register.mjs --test test/roaster/
import { register } from 'node:module';
register('./hooks.mjs', import.meta.url);
