package config

import "fmt"

// HashManagementSecret returns the bcrypt hash stored in place of a plaintext management secret.
func HashManagementSecret(secret string) (string, error) {
	return hashSecret(secret)
}

// SaveManagementSecretHash persists an already-hashed management secret, preserving comments.
// It writes to whichever management section the file already uses (management or the
// legacy remote-management), matching the path chosen when startup hashes a plaintext key.
func SaveManagementSecretHash(configFile, hashed string) error {
	if !looksLikeBcrypt(hashed) {
		return fmt.Errorf("management secret must be a bcrypt hash")
	}
	return withConfigFile(configFile, configWrite, func(file *lockedConfigFile) error {
		data := file.snapshot.data
		docs, errDecode := decodeConfigStream(data)
		if errDecode != nil {
			return errDecode
		}
		if len(docs) == 0 || len(docs[0].Content) == 0 || docs[0].Content[0].Kind != 4 /* yaml.MappingNode */ {
			return fmt.Errorf("expected root mapping node")
		}
		root := docs[0].Content[0]
		path := managementSecretPaths[0]
		if effectiveConfigValue(root, path...) == nil && effectiveConfigValue(root, managementSecretPaths[1]...) != nil {
			path = managementSecretPaths[1]
		}
		setConfigScalar(root, path, hashed)
		updated, errEncode := encodeConfigDocument(docs[0], data, docs)
		if errEncode != nil {
			return errEncode
		}
		_, errWrite := file.replace(updated)
		return errWrite
	})
}
