// Runs the extensions again: the suite turns them off before each file.
let loads = 0;
export const loadExtensions = () => import(`../extensions?load=${++loads}`);
