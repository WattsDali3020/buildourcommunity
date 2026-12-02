/** Child-process helper for R3-2 registry tests. Prints the allocated seq. */
import { _setRunRegistryDir, allocateRunSeq } from "./runRegistry.ts";

const dir = process.env.PROJECT_SCORER_RUN_REGISTRY_DIR;
if (dir) _setRunRegistryDir(dir);
const projectId = process.argv[2];
const yyyymmdd = process.argv[3];
if (!projectId || !yyyymmdd) {
  console.error("usage: allocRunSeqCli.ts <project_id> <YYYYMMDD>");
  process.exit(2);
}
process.stdout.write(String(allocateRunSeq(projectId, yyyymmdd)));
