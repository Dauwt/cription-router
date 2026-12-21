package auth

// SameSubscriptionAccount permits retaining discovery through token rotation
// and file reloads for the same account. Unidentified credentials may keep a
// catalog only while their credential material stays the same.
func (a *Auth) SameSubscriptionAccount(other *Auth) bool {
	if a == nil || other == nil || a.Provider != other.Provider || a.AuthKind() != AuthKindOAuth ||
		other.AuthKind() != AuthKindOAuth || authAttribute(a, "base_url") != authAttribute(other, "base_url") {
		return false
	}
	identified := false
	for _, field := range []string{"account_id", "account_uuid", "organization_uuid", "email"} {
		value := authMetadataString(a, field)
		if value != authMetadataString(other, field) {
			return false
		}
		identified = identified || (field != "organization_uuid" && value != "")
	}
	if a.Provider == "codex" && (IsCodexUseSIWC(a) != IsCodexUseSIWC(other) ||
		authAttribute(a, "plan_type") != authAttribute(other, "plan_type")) {
		return false
	}
	return identified || !CredentialsChanged(a, other)
}
