# Keeping campaigns apart

<sub>Last edited 23 December 2026. Last checked for Tomes 3.0.0</sub>

If you play in more than one campaign, each can have its own notes folder and
its own place for saved chronicles. You open one campaign at a time, and
everything Tomes reads and saves follows it, so two campaigns never get mixed
up.

With one campaign you need none of this. Until you add another, Tomes works as
it always has.

## Which campaign you are in

The campaign you play now is named on every page, under **Tusk's Tomes** in the
menu (at the top on a phone). It is the name in the **Campaign** box where you
add a session. **Campaign** in the menu lists every campaign you have saved
chronicles for, with the one you are in marked **Open now**.

## Add a campaign

1. Open that box under **Tusk's Tomes** and choose **Add a campaign…**, or press
   **Add a campaign** on the **Campaign** page.
2. Type its name and press **Add campaign**. If Tomes doesn't know the campaign
   you play now yet, it asks for that name first.
3. Tomes opens the new campaign. Now choose its notes under **Input folder**,
   just below. Until you do, it reads only what that campaign has saved, never
   another campaign's notes.

The campaign you played until now keeps the Input folder it had and saves where
it always did. Nothing is moved. **Cancel** changes nothing at all.

The new campaign's chronicles and transcripts go to a folder of its own inside
your Output folder. Where Tomes can open a folder window (not in Docker), you
can choose **another folder I choose** instead. It can't be inside your Output
folder, a folder of notes or another campaign's folder.

## Switch

Choose another campaign in the box under **Tusk's Tomes**, or press **Open**
beside it on the **Campaign** page. With the old tabs, use the **Campaign** box
at the top. Its Input folder comes back with it, and new chronicles go to its
place.

- A chronicle Tomes is writing by itself keeps the campaign it began with: its
  notes, and where it is saved. Switch whenever you like.
- You can't switch while this page is busy with a caption repair or reading dice,
  or is writing a chronicle itself because **Keep runs going when the page
  closes** is off.
- A chronicle you started in one campaign can only be carried on while that
  campaign is open. Tomes says which one to open.

## Move a session

Press **Show sessions** under a campaign, then **Move to…** beside the session.

- The saved chronicle moves. Its Word files and cleaned transcript are copied,
  and the old ones stay where they are, so delete those yourself if you don't
  want them. An older campaign with no notes folder still reads them as lore.
- Its Obsidian note moves too, unless you edited it: then yours stays and the new
  campaign gets one of its own.
- A Word file you edited is copied as it is, so its title still has the old
  campaign's name. The others get the new name.
- Its dice from Foundry go with it, and so does who is who in them.
- If the other campaign already has a session of that number, Tomes asks first.
- On a chronicle just finished, **More → Change its name** moves it to the
  campaign that is open the same way.
- Tomes leaves out a Word file it can't tell is this session's, because another
  session here has or had the same number, and tells you which.

## Good to know

- Two campaigns can't have the same name.
- While campaigns are kept apart, each folder inside `Sessions` counts as the
  campaign of that name, and only that campaign reads it.
- You can rename a campaign's own folder in your Output folder. Tomes finds it
  again by the small file inside it.
- The glossary, speakers, voice, **What do you find funny?** and AI settings are
  shared by all campaigns, and so are uploaded recordings and raw transcripts.
- Each campaign's folder has a small file called `campaign-folder.json`. Tomes
  looks for it before it saves there. If the folder's drive is away, a new
  chronicle is kept in your Output folder's library, and a Word file is not
  saved until the drive is back.
- In Docker, if you give Tomes another notes folder to read in place, open
  the campaign that reads it and press **Refresh** beside its Input folder.
- The first time you open another campaign, Tomes starts keeping them apart.
  Before that, they all share one Input folder.
- **Stop keeping campaigns apart** goes back to one Input folder for everything,
  the one you had before you opened another campaign. Every campaign, folder and
  chronicle stays. Open another campaign again and each goes back to the notes
  folder it had.
