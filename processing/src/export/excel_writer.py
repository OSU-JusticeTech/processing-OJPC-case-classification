import pandas as pd
import numpy as np
import openpyxl as op
from copy import copy


#Read in from excel
df = pd.read_excel("PandasTest.xlsx")
df["Charge"] = df["Charge"].str.lower()
df2 = pd.read_excel("PandasTest2.xlsx")
#TO DO: Ask about the (A) (1), etc in violent crime list (such as for burglary)
violent_crimes = ["abduction", "aggravated arson", "aggravated assault", "aggravated burglary", "aggravated menacing", "aggravated murder",  "aggravated riot", "aggravated robbery", "arson", "assault", "burglary", "domestic violence", "endangering children", "escape","extortion", "felonious assault", "felonious sexual penetration", "gross sexual imposition", "improperly discharging firearm", "inciting to violence", "inducing panic", "intimidation", "intimidation of attorney, victim, or witness", "involuntary manslaughter", "kidnapping", "menacing", "menacing by stalking", "murder", "patient abuse or neglect", "permitting child abuse", "rape", "riot", "robbery", "sexual battery", "strangulation or suffocation", "swatting", "terrorism", "trafficking in persons", "voluntary manslaughter"]

#Check criteria for record sealing qualification
df["Notes"] = np.where(df["Degree"] < 3, "Felony level too high, ", "")
df["Notes"] += np.where(df["Charge"].isin(violent_crimes), "Violent crime, ", "")
#Set flags to desired cleaned up strings/nan for empty flag rows
df["Notes"] = df["Notes"].replace("",np.nan)
df["Notes"] = df["Notes"].str.rstrip(", ")
#Final qualification if no flags raised
df["Elligible"] = df["Notes"].isna()

df2["Notes"] = np.where(df2["Degree"] < 3, "Felony level too high, ", "")
df2["Notes"] += np.where(df2["Charge"].isin(violent_crimes), "Violent crime, ", "")
#Set flags to desired cleaned up strings/nan for empty flag rows
df2["Notes"] = df2["Notes"].replace("",np.nan)
df2["Notes"] = df2["Notes"].str.rstrip(", ")
#Final qualification if no flags raised
df2["Elligible"] = df2["Notes"].isna()


#Add needed rows to tables
wb = op.load_workbook("Blank CHS.xlsx")
ws = wb.active
rows = len(df)
to_add = rows - 4
if to_add > 0:
    #Fix merged cell errors
    for merged_range in list(ws.merged_cells.ranges):
        if merged_range.min_row >= 11:
            merged_range.shift(0, to_add)
    ws.insert_rows(idx=11, amount=to_add)
    #Iterate through cells to fix formatting
    for col in range(1, 14):
        for row in range(11,(13 + to_add)):
            source_cell = ws.cell(row=row-1, column=col)
            target_cell = ws.cell(row=row, column=col)
        
        # Copy fonts, borders, and alignments to new rows
            if source_cell.has_style:
                target_cell.font = copy(source_cell.font)
                if row >= 11 and row < 11 + to_add:
                    target_cell.border = copy(source_cell.border)
                target_cell.alignment = copy(source_cell.alignment)


#Add rows to second table if needed
rows2 = len(df2)
to_add2 = rows2 - 3
if to_add2 > 0:
    ind = 18 + to_add
    for merged_range in list(ws.merged_cells.ranges):
        if merged_range.min_row >= ind:
            merged_range.shift(0, to_add2)
    ws.insert_rows(idx=ind, amount=to_add2)
    for col in range(2, 12):
            for row in range(ind - 4,(ind + to_add2 + 1)):
                source_border = ws.cell(row=row-1, column=col)
                source_cell = ws.cell(row=8,column=2)
                target_cell = ws.cell(row=row, column=col)
            
            # Copy fonts, fills, borders, and alignments safely using copy()
                if source_cell.has_style:
                    if col == 10:
                        ws.merge_cells(start_row=row,start_column=col,end_row=row,end_column=col+1)
                    target_cell.font = copy(source_cell.font)
                    if row >= ind and row < ind + to_add2:
                        target_cell.border = copy(source_border.border)
                    target_cell.alignment = copy(source_cell.alignment)
                    

wb.save("Eligibility_Spreadsheet.xlsx")
wb.close()

#Write back to excel
with pd.ExcelWriter("Eligibility_Spreadsheet.xlsx", mode = 'a', if_sheet_exists="overlay") as writer:
    #Writes to single cell fields
    name = pd.DataFrame([["Jake Fletcher"]])
    name.to_excel(writer, header = False, index = False, startcol = 2, startrow = 2)
    dob = pd.DataFrame([["2001-3-25"]])
    dob.to_excel(writer, header = False, index = False, startcol = 5, startrow = 2)
    compiler = pd.DataFrame([["Ctrl Alt Defend"]])
    compiler.to_excel(writer, header = False, index = False, startcol = 7, startrow = 2)
    date = pd.DataFrame([[pd.to_datetime('today')]])
    date.to_excel(writer, header = False, index = False, startcol = 10, startrow = 2)
    aliases = pd.DataFrame([["J"]])
    aliases.to_excel(writer, header = False, index = False, startcol = 2, startrow = 3)
    notes = pd.DataFrame([["Lame nickname"]])
    notes.to_excel(writer, header = False, index = False, startcol = 2, startrow = 4)
    #conviction table write
    df = df.drop(columns=["Name","DOB"])
    df["Conviction Date"] = df["Conviction Date"].dt.strftime("%Y-%m-%d")
    df["Final Discharge Date"] = df["Final Discharge Date"].dt.strftime("%Y-%m-%d")
    df = df[["Court","Case number","Charge","Degree","Restitution owed?", "Money owed?", "Conviction Date", "Sentence", "Final Discharge Date", "Judge","Elligible", "Notes"]]
    df.to_excel(writer, header = False, index = False, startcol = 1, startrow = 8)
    #non conviction table write
    df2["Date of decision"] = df2["Date of decision"].dt.strftime("%Y-%m-%d")
    df2 = df2[["Court","Case number","Charge","Degree","Dismissed?\nIgnored?\nEtc.", "Date of decision", "Judge","Elligible", "Notes"]]
    df2.to_excel(writer, header = False, index = False, startcol = 1, startrow = 15 + to_add)