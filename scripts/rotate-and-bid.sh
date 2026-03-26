#!/bin/bash
# Freelancer Auto-Bidder Cron Script
# Rotates skills and runs bidding 5-6 times daily

DATA_DIR="/home/sudhir/Documents/projects/agents/freelancer-auto-bidder/data"
SCRAPER_DIR="/home/sudhir/Documents/projects/agents/freelancer-auto-bidder/scraper"
LOG_FILE="/tmp/auto-bidder-cron.log"

# Skill sets (5-8 skills each)
SKILL_SET_1="AI Development,Machine Learning,Python,OpenAI,LangChain,ChatGPT,AI Chatbot Development,Large Language Model"
SKILL_SET_2="React.js,Next.js,Node.js,TypeScript,Tailwind CSS,MongoDB,Full Stack Development"
SKILL_SET_3="React Native,Flutter,Android App Development,iOS Development,Mobile App Development"
SKILL_SET_4="AWS,Docker,Kubernetes,Azure,DevOps,CI/CD,Microservices"
SKILL_SET_5="Data Science,Python,SQL,Power BI,Data Analysis,BigQuery,Pandas"
SKILL_SET_6="Blockchain,Ethereum,Solidity,Smart Contracts,Web3,Cryptocurrency"
SKILL_SET_7="Zapier,n8n,Make.com,RPA Development,Process Automation,API Integration"
SKILL_SET_8="Shopify,WooCommerce,WordPress,Laravel,Django,PHP,JavaScript"

# Current skill set file
CURRENT_SET_FILE="$DATA_DIR/current-skill-set.txt"
BID_COUNT_FILE="$DATA_DIR/bid-count.txt"

# Get current set number (1-8)
if [ -f "$CURRENT_SET_FILE" ]; then
    CURRENT_SET=$(cat "$CURRENT_SET_FILE")
else
    CURRENT_SET=1
fi

# Get bid count for current set
if [ -f "$BID_COUNT_FILE" ]; then
    BID_COUNT=$(cat "$BID_COUNT_FILE")
else
    BID_COUNT=0
fi

# Check if we need to rotate (20 bids reached)
if [ "$BID_COUNT" -ge 20 ]; then
    CURRENT_SET=$((CURRENT_SET + 1))
    if [ "$CURRENT_SET" -gt 8 ]; then
        CURRENT_SET=1
    fi
    echo "$CURRENT_SET" > "$CURRENT_SET_FILE"
    echo "0" > "$BID_COUNT_FILE"
    echo "$(date): Rotated to skill set $CURRENT_SET" >> "$LOG_FILE"
fi

# Get skills for current set
case $CURRENT_SET in
    1) SKILLS="$SKILL_SET_1" ;;
    2) SKILLS="$SKILL_SET_2" ;;
    3) SKILLS="$SKILL_SET_3" ;;
    4) SKILLS="$SKILL_SET_4" ;;
    5) SKILLS="$SKILL_SET_5" ;;
    6) SKILLS="$SKILL_SET_6" ;;
    7) SKILLS="$SKILL_SET_7" ;;
    8) SKILLS="$SKILL_SET_8" ;;
esac

# Update skills.txt with current set
echo "$SKILLS" | tr ',' '\n' > "$DATA_DIR/skills.txt"

# Restart backend to reload skills
cd /home/sudhir/Documents/projects/agents/freelancer-auto-bidder/backend
npm run build 2>/dev/null

# Kill existing scraper if running
pkill -f "tsx src/index.ts" 2>/dev/null
sleep 2

# Start scraper with current skills
cd "$SCRAPER_DIR"
nohup npx tsx src/index.ts --headless --skills "$SKILLS" > "$LOG_FILE" 2>&1 &

echo "$(date): Started bidding with skill set $CURRENT_SET: $SKILLS" >> "$LOG_FILE"
