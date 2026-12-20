package setup

import "path/filepath"

// LocalApp is where Setup puts the local app's program and where the app
// keeps its data: what the GetSetMix window (`gsm-companion app`) starts.
func LocalApp(home string) (exe, dataDir string) {
	o := Options{Home: home}
	return filepath.Join(programsDir(o), "app", appFile()), appDataDir(o)
}
