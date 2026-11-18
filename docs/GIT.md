# Git et GitHub : pas à pas

Voir la réponse détaillée dans la conversation ; résumé des commandes :

```bash
git config --global user.name  "Votre nom"
git config --global user.email "vous@exemple.com"
cd cxa
git remote add origin https://github.com/<compte>/cyclocross-analyzer.git
git push -u origin main
```

Au quotidien : `git status` → `git add -A` → `git commit -m "message"` → `git push`.

Règle d'or : **aucun GPX dans le dépôt** (le `.gitignore` les exclut ; vérifiez avec `git status` avant chaque commit).
