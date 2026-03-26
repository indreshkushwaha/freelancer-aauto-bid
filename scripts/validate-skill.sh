#!/bin/bash
# Skill validation script
# Usage: ./validate-skill.sh "Skill Name"
# Returns: true/false

SKILLS_FILE="/home/sudhir/Documents/projects/agents/freelancer-auto-bidder/data/skills.txt"

if [ $# -eq 0 ]; then
    echo "Usage: $0 'Skill Name'"
    exit 1
fi

INPUT_SKILL="$1"

# Normalize input: lowercase, remove extra spaces
NORMALIZED_INPUT=$(echo "$INPUT_SKILL" | tr '[:upper:]' '[:lower:]' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')

# Check if skill exists in file (case-insensitive, partial match allowed)
while IFS= read -r line || [[ -n "$line" ]]; do
    # Skip empty lines and header lines
    [[ -z "$line" ]] && continue
    [[ "$line" =~ ^(Skills Required|Must-Have Skills|SaaS Skills Required)$ ]] && continue
    
    # Normalize skill from file
    NORMALIZED_SKILL=$(echo "$line" | tr '[:upper:]' '[:lower:]' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
    
    # Check for exact match or .js variant
    if [[ "$NORMALIZED_INPUT" == "$NORMALIZED_SKILL" ]] || \
       [[ "$NORMALIZED_INPUT.js" == "$NORMALIZED_SKILL" ]] || \
       [[ "$NORMALIZED_INPUT" == "$NORMALIZED_SKILL.js" ]]; then
        echo "true"
        exit 0
    fi
done < "$SKILLS_FILE"

echo "false"
exit 1
