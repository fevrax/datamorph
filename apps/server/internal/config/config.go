package config

import (
	"errors"
	"fmt"
	"io"
	"net"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"

	"go.yaml.in/yaml/v3"
)

type Config struct {
	Server struct {
		ListenAddr     string   `yaml:"listen_addr"`
		TrustedProxies []string `yaml:"trusted_proxies"`
	} `yaml:"server"`
	Database struct {
		URL            string `yaml:"url"`
		MaxConns       int    `yaml:"max_conns"`
		MigrateOnStart bool   `yaml:"migrate_on_start"`
	} `yaml:"database"`
	Share struct {
		Enabled       bool  `yaml:"enabled"`
		MaxRecords    int   `yaml:"max_records"`
		MaxTotalBytes int64 `yaml:"max_total_bytes"`
	} `yaml:"share"`
	AI struct {
		BaseURL string   `yaml:"base_url"`
		APIKey  string   `yaml:"api_key"`
		Models  []string `yaml:"models"`
	} `yaml:"ai"`
	Log struct {
		Level  string `yaml:"level"`
		Format string `yaml:"format"`
	} `yaml:"log"`
	Dev struct {
		Reflection bool `yaml:"reflection"`
	} `yaml:"dev"`
}

func Load(path string) (Config, error) {
	var cfg Config
	cfg.Server.ListenAddr = ":13200"
	cfg.Database.URL = "sqlite:///data/datamorph.db"
	cfg.Database.MaxConns = 10
	cfg.Database.MigrateOnStart = true
	cfg.Share.Enabled = true
	cfg.Share.MaxRecords = 10_000
	cfg.Share.MaxTotalBytes = 1 << 30
	cfg.Log.Level, cfg.Log.Format = "info", "json"

	if path == "" {
		path = os.Getenv("CONFIG_FILE")
	}
	if path != "" {
		if err := decodeFile(path, &cfg); err != nil {
			return Config{}, err
		}
	}
	if err := cfg.applyEnv(); err != nil {
		return Config{}, err
	}
	if err := cfg.validate(); err != nil {
		return Config{}, err
	}
	return cfg, nil
}

func decodeFile(path string, cfg *Config) error {
	file, err := os.Open(path)
	if err != nil {
		return fmt.Errorf("CONFIG_FILE: %w", err)
	}
	defer func() { _ = file.Close() }()
	decoder := yaml.NewDecoder(file)
	decoder.KnownFields(true)
	if err := decoder.Decode(cfg); err != nil && !errors.Is(err, io.EOF) {
		// YAML diagnostics can quote scalar values containing credentials.
		fields := unknownFields.FindAllStringSubmatch(err.Error(), -1)
		if len(fields) > 0 {
			return fmt.Errorf("CONFIG_FILE: unknown YAML field %s", fields[0][1])
		}
		return errors.New("CONFIG_FILE: invalid YAML configuration")
	}
	if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
		return errors.New("CONFIG_FILE: expected a single YAML document")
	}
	return nil
}

var unknownFields = regexp.MustCompile(`field ([a-z_][a-z0-9_.-]*) not found in type`)

func (c *Config) applyEnv() error {
	for key, target := range map[string]*string{
		"LISTEN_ADDR": &c.Server.ListenAddr, "DATABASE_URL": &c.Database.URL,
		"OPENAI_BASE_URL": &c.AI.BaseURL, "OPENAI_API_KEY": &c.AI.APIKey,
		"LOG_LEVEL": &c.Log.Level, "LOG_FORMAT": &c.Log.Format,
	} {
		if value, exists := os.LookupEnv(key); exists {
			*target = value
		}
	}
	for key, target := range map[string]*[]string{
		"TRUSTED_PROXIES": &c.Server.TrustedProxies, "OPENAI_MODELS": &c.AI.Models,
	} {
		if value, exists := os.LookupEnv(key); exists {
			*target = nil
			for _, item := range strings.Split(value, ",") {
				if item = strings.TrimSpace(item); item != "" {
					*target = append(*target, item)
				}
			}
		}
	}
	for key, target := range map[string]*bool{
		"MIGRATE_ON_START": &c.Database.MigrateOnStart, "SHARE_ENABLED": &c.Share.Enabled,
		"DEV_REFLECTION": &c.Dev.Reflection,
	} {
		if value, exists := os.LookupEnv(key); exists {
			parsed, err := strconv.ParseBool(value)
			if err != nil {
				return fmt.Errorf("%s: expected a boolean", key)
			}
			*target = parsed
		}
	}
	for key, target := range map[string]*int{
		"DB_MAX_CONNS": &c.Database.MaxConns, "SHARE_MAX_RECORDS": &c.Share.MaxRecords,
	} {
		if value, exists := os.LookupEnv(key); exists {
			parsed, err := strconv.Atoi(value)
			if err != nil {
				return fmt.Errorf("%s: expected an integer", key)
			}
			*target = parsed
		}
	}
	if value, exists := os.LookupEnv("SHARE_MAX_TOTAL_BYTES"); exists {
		parsed, err := strconv.ParseInt(value, 10, 64)
		if err != nil {
			return errors.New("SHARE_MAX_TOTAL_BYTES: expected an integer")
		}
		c.Share.MaxTotalBytes = parsed
	}
	return nil
}

var (
	aiURL   = regexp.MustCompile(`^https://[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?(/[a-zA-Z0-9/_-]*)?$`)
	aiKey   = regexp.MustCompile(`^[a-zA-Z0-9._~+/-]+$`)
	aiModel = regexp.MustCompile(`^[a-zA-Z0-9._:/@+-]+$`)
)

func (c *Config) validate() error {
	_, port, err := net.SplitHostPort(c.Server.ListenAddr)
	if number, parseErr := strconv.ParseUint(port, 10, 16); err != nil || parseErr != nil || number == 0 {
		return errors.New("LISTEN_ADDR: expected host:port")
	}
	for _, proxy := range c.Server.TrustedProxies {
		if _, err := netip.ParsePrefix(proxy); err != nil {
			return errors.New("TRUSTED_PROXIES: invalid CIDR")
		}
	}
	if err := validateDatabaseURL(c.Database.URL); err != nil {
		return err
	}
	if c.Database.MaxConns < 1 {
		return errors.New("DB_MAX_CONNS: must be positive")
	}
	if c.Share.MaxRecords < 1 {
		return errors.New("SHARE_MAX_RECORDS: must be positive")
	}
	if c.Share.MaxTotalBytes < 1 {
		return errors.New("SHARE_MAX_TOTAL_BYTES: must be positive")
	}
	c.AI.BaseURL = strings.TrimRight(c.AI.BaseURL, "/")
	if c.AI.BaseURL != "" && !aiURL.MatchString(c.AI.BaseURL) {
		return errors.New("OPENAI_BASE_URL: expected an HTTPS API base URL")
	}
	if c.AI.APIKey != "" && c.AI.BaseURL == "" {
		return errors.New("OPENAI_BASE_URL: required when OPENAI_API_KEY is set")
	}
	if c.AI.APIKey != "" && !aiKey.MatchString(c.AI.APIKey) {
		return errors.New("OPENAI_API_KEY: invalid key format")
	}
	seen := make(map[string]bool, len(c.AI.Models))
	models := c.AI.Models[:0]
	for _, model := range c.AI.Models {
		model = strings.TrimSpace(model)
		if model == "" || seen[model] {
			continue
		}
		if !aiModel.MatchString(model) {
			return errors.New("OPENAI_MODELS: invalid model ID")
		}
		seen[model] = true
		models = append(models, model)
	}
	c.AI.Models = models
	switch c.Log.Level {
	case "debug", "info", "warn", "error":
	default:
		return errors.New("LOG_LEVEL: expected debug, info, warn or error")
	}
	if c.Log.Format != "text" && c.Log.Format != "json" {
		return errors.New("LOG_FORMAT: expected text or json")
	}
	return nil
}

func validateDatabaseURL(raw string) error {
	const invalid = "DATABASE_URL: expected SQLite, PostgreSQL or MySQL URL"
	if raw == "sqlite::memory:" || strings.HasPrefix(raw, "sqlite://") && len(raw) > len("sqlite://") {
		return nil
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Hostname() == "" || parsed.Fragment != "" {
		return errors.New(invalid)
	}
	switch parsed.Scheme {
	case "postgres", "postgresql", "mysql":
		return nil
	default:
		return errors.New(invalid)
	}
}
