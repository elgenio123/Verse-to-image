import {randomBytes,scryptSync} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const path=fileURLToPath(new URL('../../.env',import.meta.url));
const password=randomBytes(18).toString('base64url'),salt=randomBytes(32).toString('hex');
const env=await readFile(path,'utf8');await writeFile(path,env.replace(/^ADMIN_PASSWORD_HASH=.*$/m,`ADMIN_PASSWORD_HASH=${salt}:${scryptSync(password,salt,64).toString('hex')}`),{mode:0o600});
console.log(`New administrator password (save now): ${password}\nApply it in the saved Docker mode:\n  docker compose up -d --force-recreate api\nClear existing sessions as described in README.`);
