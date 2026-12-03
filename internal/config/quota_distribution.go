package config

// ValidQuotaWeightWindow is shared by management validation and runtime selection.
func ValidQuotaWeightWindow(window string) bool {
	return window == "" || window == "5h" || window == "weekly" || window == "both"
}
