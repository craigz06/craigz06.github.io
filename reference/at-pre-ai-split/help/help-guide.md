# Storyhold help guide

This guide answers common questions about using Storyhold on storyhold.net. It is written for family members, not programmers. Anything marked **Coming later** is planned but not built yet.

## What Storyhold is

Storyhold keeps your family's stories, the people in them, photos, videos and places in one place. It also builds an "AI Primer": a summary of you and what you're working toward, which you can paste into any AI chat (Claude, ChatGPT, Gemini and others) so the AI starts out knowing you.

Your Storyhold is a folder of plain files on your own computer. The website is only the program you use to look at and edit that folder. Your stories, photos and family records are not uploaded to storyhold.net, and Storyhold works offline once it is set up.

Storyhold is in beta testing. It is free while we test it, and things may change.

## What you need

- A desktop or laptop computer, Mac or Windows.
- Google Chrome or Microsoft Edge. Other browsers (Safari, Firefox) and phones or tablets can't save to a folder on your computer, so Storyhold can't work in them.

## Starting a Storyhold

1. Go to storyhold.net and click **Create an account**, or **Log in** if you already have one. Your account holds only your name, email and preferences. Your Storyhold itself is never stored in your account.
2. **Your name:** type the name your Storyhold is about. You can change it later.
3. **Your Storyhold folder:** make a new, empty folder on your computer, for example right-click your desktop and make a folder called **My Storyhold**. Then click **Choose folder** and pick it. Chrome or Edge will ask to let storyhold.net edit the folder: choose **Allow**. Storyhold then checks the folder and shows a tick next to each check.
4. **Start your family Storyhold:** click **Start my family Storyhold**. This sets up your Storyhold inside the folder and opens it. It starts you with five eras (Childhood, School Years, Early Career, Family Years, Later Years), which you can rename, reorder or delete.
5. **Your Aims interview (optional):** click **Start your Aims interview** to copy a short interview, paste it into a chat with any AI, and answer a few questions. The AI ends with a summary; paste it back into Storyhold, click **Review it**, then **Save my Aims**. No AI handy? Click **Write it yourself**. You can add more Aims at any time.

## Connecting your folder on a later visit

Each time you come back, Storyhold needs permission to use your folder again. Click **Choose folder** and pick the **same folder** you used before. If the browser asks, choose **Allow**. If you pick a different folder, you'll see a different (or empty) Storyhold.

If Storyhold says it can't save, the usual fixes are:
- Make sure you're using Chrome or Edge on a computer.
- Choose the same folder again and click **Allow**.
- Don't choose a folder inside iCloud Drive's Desktop & Documents sync or another syncing folder that moves files around while Storyhold is using them.

## Adding stories

- Click the **+** next to **Stories** in the left menu, or the **+ Add Story** button.
- Fill in the **Title**. Everything else is optional: **Category**, **Place**, **Era**, **Date of Event** (a year like 1962, a month like 1962-03, or a full date like 1962-03-14), **Source** (memory, letter, interview…), **Confidence**, a **YouTube link**, the story itself under **Description**, **Photos** and **Tags**.
- Tick **Hero video or image is AI generated** if the main picture or video was made by AI. Storyhold then shows a small "AI gen" mark on it.
- Click **Save**. The story is saved as a file in your Storyhold folder.
- To change a story later, click **✎ Edit** on it. To remove one, use **Delete story**.

## Adding photos and videos

- **Photos:** add them in the **Photos** part of the story form. Each photo is copied into the `photos` folder inside your Storyhold. Storyhold gives each new photo its own name ending in a short random tag (for example `grandmas-farm-x7k2.jpg`), so two photos never overwrite each other.
- **Videos:** after a story is saved, click **+ Add Video** on it (or **Change Video** to replace one). The video is copied into the `videos` folder in your Storyhold and becomes the story's main ("hero") video. Large videos take more room in your folder, so shorter clips work best.
- **Your picture:** click the round picture at the top of the left menu to choose a photo of yourself.
- **All your photos:** **Settings → Photos** shows every photo in your Storyhold, with a search box.

## Family and people

- The **Family** section of the left menu lists your family. Click the **+** next to **Family** to add a person, or open a person to change their name, dates, places, parents, children and a short biography.
- The **Tree** switch above the family list shows everyone in a family tree.
- Each person can have their own page with their photos and the stories they appear in.

## Eras

Eras are the chapters of a life, such as Childhood or Early Career. Every story can belong to an era, and the left menu lists your stories by era. Open an era's page to change its title, date range, story excerpt, main picture or video, photos and places lived, then click **Save era**. **Delete era** removes it. Within an era, drag a story's ⠿ handle to change the order of its stories.

## Observations

Observations (short notes on things you notice over time) are part of the founder's own Storyhold at craig.storyhold.net. **Coming later:** they are not yet part of a Storyhold you start on storyhold.net.

## Importing a family tree (GEDCOM)

If your family tree is on Ancestry, FamilySearch, MyHeritage, Gramps or another family-tree program, you can bring it in:

1. On that site, look for **Export** or **Download GEDCOM** and save the `.ged` file to your computer.
2. In Storyhold, open **Settings → Import/Export** and click **Choose a .ged file**. (Connect your Storyhold folder first.)
3. Storyhold reads the file in your browser. The file is never sent anywhere.
4. You see a list of every proposed change: new people, new family links, and facts that would fill in or change what you already have. Each has a tick box; use **tick all** or **untick all** to change many at once.
5. Click **Add to my Storyhold** to save only the ticked changes, or **Cancel**.

Before it changes anyone, Storyhold saves a backup of each person file it touches, inside an `imports` folder in your Storyhold. People already in your Storyhold are matched by the same name and birth year, so the same person isn't added twice; if two people look alike but differ, the list tells you why they were treated as different people.

## Importing social media

In **Settings → Import/Export**:
- **Facebook:** use **Download your Facebook JSON data** to ask Facebook for your data (choose JSON format; Facebook emails you when it's ready). Then click **Process Facebook data** and pick the zip Facebook sent. Your posts wait in a review list, where you click **Keep** or **Skip** on each one. Imported posts are private and wait for your review.
- **Coming later:** LinkedIn, YouTube, Claude and ChatGPT imports. Their buttons are shown but not working yet.

## Contributions (stories from relatives)

Relatives can send stories to the founder's Storyhold through **Contribute a Story** on craig.storyhold.net. The form shows the story for review before anything is sent. Sent stories wait on the **Contributions** page until they are approved or rejected, and approved ones appear in the **Waiting for review** list under Import/Export.

**Coming later:** for a Storyhold you start on storyhold.net, receiving contributions from relatives still needs a technical step on the owner's computer, so it isn't ready for everyday use yet.

## The AI Primer and the AI Kit

- **Copy Primer** (the green button at the top) copies your AI Primer: a summary of you, your Aims and your goals. Paste it at the start of a new chat with any AI, so the AI knows who you are and what you're working toward. If you haven't built a Primer yet, the button copies an interview instead, which helps you make one.
- **Settings → My Account** shows your name, plan and preferences.
- **Settings → AI Context** shows the parts that make up your Primer (Primer, Goals, Intentions) so you can read and edit them.
- **Settings → Standard Prompts** turns extra instructions in your Primer on or off, such as "Fact or Guess" or "Plain Language".
- **Interview kits for family members:** a person's page can copy an interview prompt to paste into ChatGPT or Claude. The AI interviews you about that person and writes files you save in your Storyhold folder.
- **Coming later:** Turning Point Extraction (finding the turning points in your AI chats) and the daily Objectives check-in with your AI on storyhold.net.

## Sharing a copy

- **Settings → Import/Export → Save a copy to a drive** copies your whole Storyhold to an SD card, USB drive or another folder. A progress bar shows how far it has got. If some files couldn't be copied, it lists them in "FILES NOT COPIED.txt" in the copy; run it again and choose the same place to copy just the missing ones.
- You can give that copy to a relative. They open it in Chrome or Edge, choose it as their folder, and then have their own Storyhold to build on.
- **Coming later:** combining two copies back together, with every change credited to the person who made it. When two people disagree about a fact, such as a birth year, both versions will be kept side by side until someone picks one. Today, once you hand over a copy, the two copies go their separate ways.

## Publishing

A Storyhold you start on storyhold.net stays on your computer. There is no button to put it online as a website. The founder's own Storyhold at craig.storyhold.net is published separately, as an example of what a full Storyhold looks like.

**Coming later:** nothing is announced yet for publishing your own Storyhold as a website.

## Privacy

- Your stories, photos, videos and family records stay in the folder on your computer. storyhold.net never uploads them.
- Your account holds only your name, email, plan and preferences.
- **Coming later:** a Visibility page (Public / Private) for each person. It exists in the founder's own Storyhold but not yet in one you start on storyhold.net.
- Imported social media posts and phone contacts are private: they are never published or shared.
- **Coming later:** leaving records marked private out of copies you share with relatives.
- **This help chat:** questions you type here go to an AI service (Anthropic's Claude) to be answered. The chat sends only what you type and the last few messages of this conversation, never anything from your Storyhold folder. Don't type private family details. Storyhold keeps only a count of how many questions were asked, not the questions themselves.

## Backups and safety

- Your Storyhold is ordinary files, so any backup you already use for your computer (Time Machine, File History, an external drive) also backs up your Storyhold.
- **Save a copy to a drive** (see Sharing a copy) is an easy way to keep a spare copy on an SD card or USB drive.
- Deleting a story removes its file from your folder. **Coming later:** a "Recently deleted" list with Restore.

## The help chat

On every storyhold.net page, the dark green **Ask for help** button at the top right opens this help chat. If the button or the chat window is in front of something, such as a menu, drag it out of the way: drag the button itself, or drag the chat window by its green top bar. Click **×** to close the chat.

## Getting more help

If this guide doesn't answer your question, the help assistant will say so and tell you how to reach the person who looks after Storyhold.
