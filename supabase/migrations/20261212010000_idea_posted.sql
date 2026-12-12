-- Ideas whose final videos are all scheduled move to 'posted' (stored, not shown as a board column).
alter type idea_status add value if not exists 'posted';
