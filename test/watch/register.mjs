// node --import ./test/watch/register.mjs --test test/watch/watch.test.mjs
import { register } from 'node:module';
register('./hooks.mjs', import.meta.url);
