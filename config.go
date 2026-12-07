package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

type Config struct {
	GameDir      string `json:"game_dir"`
	WorkshopDir  string `json:"workshop_dir"`
	ProjectsRoot string `json:"projects_root"`
	DocsDir      string `json:"docs_dir"`
	Host         string `json:"host"`
	Port         int    `json:"port"`
	LintCommand  string `json:"lint_command"`
}

func defaultConfig() Config {
	d := discoverPaths()
	return Config{
		GameDir:      d.Game,
		WorkshopDir:  d.Workshop,
		ProjectsRoot: filepath.Join(homeDir(), "Projects"),
		DocsDir:      "",
		Host:         "127.0.0.1",
		Port:         8765,
	}
}

func normalizeConfig(cfg Config) Config {
	def := defaultConfig()
	if strings.TrimSpace(cfg.ProjectsRoot) == "" {
		cfg.ProjectsRoot = def.ProjectsRoot
	}
	if strings.TrimSpace(cfg.Host) == "" {
		cfg.Host = def.Host
	}
	if cfg.Port == 0 {
		cfg.Port = def.Port
	}
	cfg.GameDir = strings.TrimSpace(cfg.GameDir)
	cfg.WorkshopDir = strings.TrimSpace(cfg.WorkshopDir)
	cfg.ProjectsRoot = strings.TrimSpace(cfg.ProjectsRoot)
	cfg.DocsDir = strings.TrimSpace(cfg.DocsDir)
	cfg.LintCommand = strings.TrimSpace(cfg.LintCommand)
	cfg.Host = strings.TrimSpace(cfg.Host)
	return cfg
}

func mergeConfig(base, over Config) Config {
	if strings.TrimSpace(over.GameDir) != "" {
		base.GameDir = over.GameDir
	}
	if strings.TrimSpace(over.WorkshopDir) != "" {
		base.WorkshopDir = over.WorkshopDir
	}
	if strings.TrimSpace(over.ProjectsRoot) != "" {
		base.ProjectsRoot = over.ProjectsRoot
	}
	if strings.TrimSpace(over.DocsDir) != "" {
		base.DocsDir = over.DocsDir
	}
	if strings.TrimSpace(over.Host) != "" {
		base.Host = over.Host
	}
	if over.Port != 0 {
		base.Port = over.Port
	}
	if strings.TrimSpace(over.LintCommand) != "" {
		base.LintCommand = over.LintCommand
	}
	return base
}

func loadConfig() Config {
	cfg := defaultConfig()
	b, err := os.ReadFile(configPath())
	if err == nil {
		var disk Config
		if json.Unmarshal(b, &disk) == nil {
			cfg = mergeConfig(cfg, disk)
		}
		return normalizeConfig(cfg)
	}
	legacy := filepath.Join(ideDir(), "config.json")
	b, err = os.ReadFile(legacy)
	if err == nil {
		var disk Config
		if json.Unmarshal(b, &disk) == nil {
			cfg = mergeConfig(cfg, disk)
			_ = saveConfig(cfg)
			_ = os.Remove(legacy)
		}
	}
	return normalizeConfig(cfg)
}

func saveConfig(cfg Config) error {
	cfg = normalizeConfig(cfg)
	if err := ensureDir(filepath.Dir(configPath())); err != nil {
		return err
	}
	b, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(configPath(), b, 0o644)
}

func ideDir() string {
	cwd, _ := os.Getwd()
	if cwd != "" && fileExists(filepath.Join(cwd, "web", "index.html")) {
		return cwd
	}
	exe, err := os.Executable()
	if err == nil {
		d := filepath.Dir(exe)
		if fileExists(filepath.Join(d, "web", "index.html")) {
			return d
		}
	}
	return cwd
}
